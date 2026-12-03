from collections.abc import Collection
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import joinedload

from ...extensions import db
from ...models import Conversation, SwarmAgent, SwarmEvent, SwarmTask
from ..devices import DeviceContext
from ..errors import ServiceError
from ..projects.commands import ensure_project
from .constants import (
    ACTIVE_AGENT_STATUSES,
    ACTIVE_TASK_STATUSES,
    AGENT_FIELDS,
    FILE_OPERATIONS,
    SWARM_AGENT_STATUSES,
    SWARM_DECISION_MODES,
    TERMINAL_AGENT_STATUSES,
    TERMINAL_TASK_STATUSES,
)

WRITABLE_AGENT_FIELDS = {
    json_key: (attr, kind) for attr, json_key, kind, writable in AGENT_FIELDS if writable
}


def _workspace_name(path_str: str) -> str:
    normalized = path_str.replace("\\", "/").rstrip("/")
    return normalized.rsplit("/", 1)[-1] or "Workspace"


def _parse_opt_uuid(raw: Any) -> UUID | None:
    if raw is None or raw == "":
        return None
    if not isinstance(raw, str):
        raise ServiceError("validation_error", 422)
    try:
        return UUID(raw)
    except ValueError as err:
        raise ServiceError("validation_error", 422) from err


def _parse_int(raw: Any, default: int, minimum: int, maximum: int) -> int:
    if raw is None:
        return default
    if isinstance(raw, bool):
        raise ServiceError("validation_error", 422)
    try:
        value = int(raw)
    except (TypeError, ValueError) as err:
        raise ServiceError("validation_error", 422) from err
    if value < minimum or value > maximum:
        raise ServiceError("validation_error", 422)
    return value


def _validate_agent_value(value: Any, kind: str) -> Any:
    if kind == "agent_status":
        if not isinstance(value, str) or value not in SWARM_AGENT_STATUSES:
            raise ServiceError("validation_error", 422)
        return value
    if kind == "str":
        if not isinstance(value, str):
            raise ServiceError("validation_error", 422)
        return value
    if kind == "opt_str":
        if value is not None and not isinstance(value, str):
            raise ServiceError("validation_error", 422)
        return value
    if kind == "bool":
        if not isinstance(value, bool):
            raise ServiceError("validation_error", 422)
        return value
    if kind == "file_changes":
        if not isinstance(value, list):
            raise ServiceError("validation_error", 422)
        for item in value:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("path"), str)
                or item.get("operation") not in FILE_OPERATIONS
            ):
                raise ServiceError("validation_error", 422)
        return value
    raise ServiceError("validation_error", 422)


def _owned_task(user_id: UUID, task_id: UUID, *, lock: bool = False) -> SwarmTask:
    stmt = db.select(SwarmTask).where(SwarmTask.id == task_id, SwarmTask.user_id == user_id)
    if lock:
        stmt = stmt.with_for_update()
    task = db.session.scalar(stmt)
    if not task:
        raise ServiceError("not_found", 404)
    return task


def _owned_agent(user_id: UUID, agent_id: UUID) -> SwarmAgent:
    agent = db.session.scalar(
        db.select(SwarmAgent)
        .join(SwarmTask, SwarmAgent.task_id == SwarmTask.id)
        .where(SwarmAgent.id == agent_id, SwarmTask.user_id == user_id)
    )
    if not agent:
        raise ServiceError("not_found", 404)
    return agent


def _append_event(
    task: SwarmTask,
    event_type: str,
    payload: dict[str, Any],
    agent_id: UUID | None = None,
) -> SwarmEvent:
    task.event_seq = (task.event_seq or 0) + 1
    event = SwarmEvent(
        task_id=task.id,
        agent_id=agent_id,
        sequence=task.event_seq,
        event_type=event_type,
        payload=payload,
    )
    db.session.add(event)
    return event


def _transition_task(
    task: SwarmTask,
    allowed_from: Collection[str],
    next_status: str,
    event_type: str,
    payload: dict[str, Any],
    *,
    finalize_agents_as: str | None = None,
) -> SwarmTask:
    if task.status not in allowed_from:
        raise ServiceError("invalid_task_state", 409)
    task.status = next_status
    if next_status in TERMINAL_TASK_STATUSES:
        task.pending_decision = None
        task.pending_questions = None
    if finalize_agents_as:
        now = datetime.now(UTC)
        for agent in task.agents:
            if finalize_agents_as == "completed" and agent.is_coordinator:
                agent.status = "completed"
                agent.completed_at = now
            elif finalize_agents_as != "completed" and agent.status in ACTIVE_AGENT_STATUSES:
                agent.status = finalize_agents_as
                agent.completed_at = now
    _append_event(task, event_type, payload)
    return task


def list_tasks(user_id: UUID) -> list[SwarmTask]:
    return list(
        db.session.scalars(
            db.select(SwarmTask)
            .options(joinedload(SwarmTask.project))
            .where(SwarmTask.user_id == user_id)
            .order_by(SwarmTask.updated_at.desc())
        )
    )


def get_task(user_id: UUID, task_id: UUID) -> SwarmTask:
    return _owned_task(user_id, task_id)


def create_task(user_id: UUID, payload: dict[str, Any], device: DeviceContext) -> SwarmTask:
    goal = str(payload.get("goal") or "").strip()
    workspace_path = str(payload.get("workspacePath") or "").strip()[:1024]
    if not goal or not workspace_path:
        raise ServiceError("validation_error", 422)
    decision_mode = str(payload.get("decisionMode") or "user")
    if decision_mode not in SWARM_DECISION_MODES:
        raise ServiceError("validation_error", 422)
    model_id = _parse_opt_uuid(payload.get("coordinatorModelId"))
    max_concurrency = _parse_int(payload.get("maxConcurrency"), default=4, minimum=1, maximum=8)
    raw_skills = payload.get("enabledSkillIds") or []
    raw_mcps = payload.get("enabledMcpIds") or []
    if not isinstance(raw_skills, list) or not isinstance(raw_mcps, list):
        raise ServiceError("validation_error", 422)

    project = ensure_project(
        user_id,
        device,
        workspace_path,
        _workspace_name(workspace_path),
        kind="swarm",
        reuse_existing=True,
    )
    title = str(payload.get("title") or "").strip()[:200] or goal[:80]
    task = SwarmTask(
        user_id=user_id,
        project_id=project.id,
        title=title,
        goal=goal,
        status="clarifying",
        coordinator_model_id=model_id,
        reasoning_effort=str(payload.get("reasoningEffort") or "")[:100],
        decision_mode=decision_mode,
        enabled_skill_ids=[str(item) for item in raw_skills],
        enabled_mcp_ids=[str(item) for item in raw_mcps],
        max_concurrency=max_concurrency,
        event_seq=0,
    )
    db.session.add(task)
    db.session.flush()

    conversation = Conversation(project_id=project.id, title=f"[Swarm] {title}", kind="swarm")
    db.session.add(conversation)
    db.session.flush()

    coordinator = SwarmAgent(
        task_id=task.id,
        conversation_id=conversation.id,
        role="Coordinator",
        prompt=goal,
        is_coordinator=True,
        model_id=model_id,
        status="idle",
    )
    db.session.add(coordinator)
    db.session.flush()
    _append_event(
        task,
        "task.created",
        {"goal": goal, "decisionMode": decision_mode},
        coordinator.id,
    )
    db.session.commit()
    return task


def delete_task(user_id: UUID, task_id: UUID) -> None:
    task = _owned_task(user_id, task_id, lock=True)
    db.session.delete(task)
    db.session.commit()


def ask_questions(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    questions = payload.get("questions")
    if not isinstance(questions, list):
        raise ServiceError("validation_error", 422)
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_questions = questions
    _transition_task(
        task,
        ("clarifying", "ready_to_run"),
        "clarifying",
        "clarification.asked",
        {"questions": questions},
    )
    db.session.commit()
    return task


def answer_questions(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    answers = payload.get("answers")
    if not isinstance(answers, dict):
        raise ServiceError("validation_error", 422)
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_questions = None
    _transition_task(
        task,
        ("clarifying", "ready_to_run"),
        "clarifying",
        "clarification.answered",
        {"answers": answers},
    )
    db.session.commit()
    return task


def propose_plan(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    plan = payload.get("plan")
    if not isinstance(plan, dict):
        raise ServiceError("validation_error", 422)
    task = _owned_task(user_id, task_id, lock=True)
    task.plan_json = plan
    task.pending_questions = None
    _transition_task(
        task,
        ("clarifying", "ready_to_run"),
        "ready_to_run",
        "plan.proposed",
        {"plan": plan},
    )
    db.session.commit()
    return task


def confirm_plan(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    base_tree = str(payload.get("baseTree") or "")[:64]
    task = _owned_task(user_id, task_id, lock=True)
    if base_tree:
        task.base_tree = base_tree
    _transition_task(
        task,
        ("clarifying", "ready_to_run"),
        "running",
        "task.started",
        {"baseTree": task.base_tree},
    )
    db.session.commit()
    return task


def ask_decision(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    decision = payload.get("decision")
    if not isinstance(decision, dict):
        raise ServiceError("validation_error", 422)
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_decision = decision
    _transition_task(
        task,
        ("running", "waiting_user"),
        "waiting_user",
        "decision.asked",
        {"decision": decision},
    )
    db.session.commit()
    return task


def resolve_decision(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    resolution = payload.get("resolution")
    if not isinstance(resolution, dict):
        raise ServiceError("validation_error", 422)
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_decision = None
    _transition_task(
        task,
        ("waiting_user", "running"),
        "running",
        "decision.resolved",
        {"resolution": resolution},
    )
    db.session.commit()
    return task


def record_inbox_event(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    content = str(payload.get("content") or "").strip()
    source = str(payload.get("source") or "user")[:32]
    if not content:
        raise ServiceError("validation_error", 422)
    task = _owned_task(user_id, task_id, lock=True)
    if task.status in TERMINAL_TASK_STATUSES:
        raise ServiceError("invalid_task_state", 409)
    _append_event(task, "coordinator.inbox", {"source": source, "content": content[:2000]})
    db.session.commit()
    return task


def spawn_agent(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmAgent:
    task = _owned_task(user_id, task_id, lock=True)
    if task.status not in {"running", "waiting_user"}:
        raise ServiceError("invalid_task_state", 409)
    active_workers = sum(
        1 for item in task.agents if not item.is_coordinator and item.status == "running"
    )
    if active_workers >= task.max_concurrency:
        raise ServiceError("concurrency_limit_reached", 409)

    role = str(payload.get("role") or "").strip()[:120]
    prompt = str(payload.get("prompt") or "").strip()
    if not role or not prompt:
        raise ServiceError("validation_error", 422)
    parent_id = _parse_opt_uuid(payload.get("parentAgentId"))
    model_id = _parse_opt_uuid(payload.get("modelId")) or task.coordinator_model_id

    conversation = Conversation(
        project_id=task.project_id,
        title=f"[Swarm:{role}] {task.title}",
        kind="swarm",
    )
    db.session.add(conversation)
    db.session.flush()

    agent = SwarmAgent(
        task_id=task.id,
        parent_agent_id=parent_id,
        conversation_id=conversation.id,
        role=role,
        prompt=prompt,
        is_coordinator=False,
        needs_browser=bool(payload.get("needsBrowser")),
        model_id=model_id,
        status="running",
        sandbox_path=str(payload.get("sandboxPath") or "")[:500],
        base_tree=str(payload.get("baseTree") or task.base_tree)[:64],
    )
    db.session.add(agent)
    db.session.flush()
    _append_event(
        task,
        "agent.spawned",
        {
            "batchId": str(payload.get("batchId") or "")[:200],
            "role": role,
            "parentAgentId": str(parent_id) if parent_id else None,
            "needsBrowser": agent.needs_browser,
        },
        agent.id,
    )
    db.session.commit()
    return agent


def update_agent(user_id: UUID, agent_id: UUID, payload: dict[str, Any]) -> SwarmAgent:
    agent = _owned_agent(user_id, agent_id)
    task = _owned_task(user_id, agent.task_id, lock=True)

    validated: dict[str, Any] = {}
    for json_key, (attr, kind) in WRITABLE_AGENT_FIELDS.items():
        if json_key in payload:
            validated[attr] = _validate_agent_value(payload[json_key], kind)

    next_status = validated.get("status")
    if (
        not agent.is_coordinator
        and agent.status in TERMINAL_AGENT_STATUSES
        and (next_status is not None and next_status != agent.status or "error_code" in validated)
    ):
        raise ServiceError("agent_terminal_state", 409)

    for attr, value in validated.items():
        setattr(agent, attr, value)

    if agent.status in TERMINAL_AGENT_STATUSES and not agent.completed_at:
        agent.completed_at = datetime.now(UTC)

    _append_event(
        task,
        "agent.updated",
        {
            "role": agent.role,
            "status": agent.status,
            "merged": agent.merged,
            "changedCount": len(agent.changed_files),
        },
        agent.id,
    )
    db.session.commit()
    return agent


def complete_task(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    summary = str(payload.get("summary") or "")
    task = _owned_task(user_id, task_id, lock=True)
    task.summary = summary
    _transition_task(
        task,
        ("running", "waiting_user"),
        "completed",
        "task.completed",
        {"summary": summary},
        finalize_agents_as="completed",
    )
    db.session.commit()
    return task


def stop_task(user_id: UUID, task_id: UUID) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    _transition_task(
        task,
        ACTIVE_TASK_STATUSES,
        "cancelled",
        "task.cancelled",
        {},
        finalize_agents_as="cancelled",
    )
    db.session.commit()
    return task


def fail_task(user_id: UUID, task_id: UUID, payload: dict[str, Any]) -> SwarmTask:
    error_code = str(payload.get("errorCode") or "swarm_failed")[:500]
    task = _owned_task(user_id, task_id, lock=True)
    task.error_code = error_code
    _transition_task(
        task,
        ACTIVE_TASK_STATUSES,
        "failed",
        "task.failed",
        {"errorCode": error_code},
        finalize_agents_as="failed",
    )
    db.session.commit()
    return task
