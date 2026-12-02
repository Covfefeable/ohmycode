from datetime import UTC, datetime
from pathlib import PurePosixPath, PureWindowsPath
from uuid import UUID

from ...extensions import db
from ...models import Conversation, Project, SwarmAgent, SwarmEvent, SwarmTask
from ..devices import DeviceContext
from ..errors import ServiceError

TERMINAL_AGENT_STATES = {"completed", "failed", "cancelled"}


def _workspace_name(path_str: str) -> str:
    cleaned = path_str.rstrip("/\\")
    if not cleaned:
        return "Workspace"
    return PureWindowsPath(cleaned).name or PurePosixPath(cleaned).name or cleaned


def _get_or_create_project(user_id: UUID, workspace_path: str, device: DeviceContext) -> Project:
    project = db.session.scalar(
        db.select(Project).where(
            Project.user_id == user_id,
            Project.device_id == device.id,
            Project.path == workspace_path,
        )
    )
    if project:
        return project
    project = Project(
        user_id=user_id,
        device_id=device.id,
        device_name=device.name,
        name=_workspace_name(workspace_path),
        path=workspace_path,
        kind="swarm",
    )
    db.session.add(project)
    db.session.flush()
    return project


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
    payload: dict | None = None,
    agent_id: UUID | None = None,
) -> SwarmEvent:
    last_seq = db.session.scalar(
        db.select(db.func.max(SwarmEvent.sequence)).where(SwarmEvent.task_id == task.id)
    )
    event = SwarmEvent(
        task_id=task.id,
        agent_id=agent_id,
        sequence=(last_seq or 0) + 1,
        event_type=event_type,
        payload=payload or {},
    )
    db.session.add(event)
    return event


def list_tasks(user_id: UUID) -> list[SwarmTask]:
    return list(
        db.session.scalars(
            db.select(SwarmTask)
            .where(SwarmTask.user_id == user_id)
            .order_by(SwarmTask.updated_at.desc())
        )
    )


def get_task(user_id: UUID, task_id: UUID) -> SwarmTask:
    return _owned_task(user_id, task_id)


def create_task(user_id: UUID, payload: dict, device: DeviceContext) -> SwarmTask:
    goal = str(payload.get("goal") or "").strip()
    workspace_path = str(payload.get("workspacePath") or "").strip()
    if not goal or not workspace_path:
        raise ServiceError("validation_error", 422)
    decision_mode = str(payload.get("decisionMode") or "user")
    if decision_mode not in {"user", "coordinator"}:
        raise ServiceError("validation_error", 422)
    model_id_raw = payload.get("coordinatorModelId")
    model_id = UUID(str(model_id_raw)) if model_id_raw else None
    max_concurrency = max(1, min(8, int(payload.get("maxConcurrency") or 4)))

    project = _get_or_create_project(user_id, workspace_path, device)
    title = str(payload.get("title") or goal[:80]).strip() or "New swarm"
    task = SwarmTask(
        user_id=user_id,
        project_id=project.id,
        title=title,
        goal=goal,
        status="clarifying",
        coordinator_model_id=model_id,
        reasoning_effort=str(payload.get("reasoningEffort") or ""),
        decision_mode=decision_mode,
        enabled_skill_ids=[str(item) for item in (payload.get("enabledSkillIds") or [])],
        enabled_mcp_ids=[str(item) for item in (payload.get("enabledMcpIds") or [])],
        max_concurrency=max_concurrency,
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


def ask_questions(user_id: UUID, task_id: UUID, questions: list[dict]) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_questions = questions
    task.status = "clarifying"
    _append_event(task, "clarification.asked", {"questions": questions})
    db.session.commit()
    return task


def answer_questions(user_id: UUID, task_id: UUID, answers: dict) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_questions = None
    _append_event(task, "clarification.answered", {"answers": answers})
    db.session.commit()
    return task


def propose_plan(user_id: UUID, task_id: UUID, plan: dict) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.plan_json = plan
    task.pending_questions = None
    task.status = "ready_to_run"
    _append_event(task, "plan.proposed", {"plan": plan})
    db.session.commit()
    return task


def confirm_plan(user_id: UUID, task_id: UUID, base_tree: str = "") -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    if task.status not in {"ready_to_run", "clarifying"}:
        raise ServiceError("invalid_task_state", 409)
    task.status = "running"
    if base_tree:
        task.base_tree = base_tree
    _append_event(task, "task.started", {"baseTree": task.base_tree})
    db.session.commit()
    return task


def ask_decision(user_id: UUID, task_id: UUID, decision: dict) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_decision = decision
    task.status = "waiting_user"
    _append_event(task, "decision.asked", {"decision": decision})
    db.session.commit()
    return task


def resolve_decision(user_id: UUID, task_id: UUID, resolution: dict) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.pending_decision = None
    if task.status == "waiting_user":
        task.status = "running"
    _append_event(task, "decision.resolved", {"resolution": resolution})
    db.session.commit()
    return task


def spawn_agent(user_id: UUID, task_id: UUID, payload: dict) -> SwarmAgent:
    task = _owned_task(user_id, task_id, lock=True)
    role = str(payload.get("role") or "").strip()
    prompt = str(payload.get("prompt") or "").strip()
    if not role or not prompt:
        raise ServiceError("validation_error", 422)
    parent_id_raw = payload.get("parentAgentId")
    parent_id = UUID(str(parent_id_raw)) if parent_id_raw else None
    model_id_raw = payload.get("modelId")
    model_id = UUID(str(model_id_raw)) if model_id_raw else task.coordinator_model_id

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
        sandbox_path=str(payload.get("sandboxPath") or ""),
        base_tree=str(payload.get("baseTree") or task.base_tree),
    )
    db.session.add(agent)
    db.session.flush()
    _append_event(
        task,
        "agent.spawned",
        {
            "role": role,
            "parentAgentId": str(parent_id) if parent_id else None,
            "needsBrowser": agent.needs_browser,
        },
        agent.id,
    )
    db.session.commit()
    return agent


def update_agent(user_id: UUID, agent_id: UUID, payload: dict) -> SwarmAgent:
    agent = _owned_agent(user_id, agent_id)
    task = _owned_task(user_id, agent.task_id, lock=True)
    next_status = payload.get("status")
    if (
        not agent.is_coordinator
        and agent.status in TERMINAL_AGENT_STATES
        and next_status is not None
        and next_status != agent.status
    ):
        raise ServiceError("agent_terminal_state", 409)

    for field, key in [
        ("status", "status"),
        ("sandbox_path", "sandboxPath"),
        ("base_tree", "baseTree"),
        ("after_tree", "afterTree"),
        ("changed_files", "changedFiles"),
        ("merged", "merged"),
        ("summary", "summary"),
        ("error_code", "errorCode"),
    ]:
        if key in payload:
            if key == "errorCode" and not agent.is_coordinator and agent.status == "completed":
                continue
            setattr(agent, field, payload[key])
    if agent.status in TERMINAL_AGENT_STATES and not agent.completed_at:
        agent.completed_at = datetime.now(UTC)
    _append_event(
        task,
        "agent.updated",
        {
            "role": agent.role,
            "status": agent.status,
            "merged": agent.merged,
            "changedCount": len(agent.changed_files or []),
        },
        agent.id,
    )
    db.session.commit()
    return agent


def complete_task(user_id: UUID, task_id: UUID, summary: str) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.status = "completed"
    task.summary = summary
    task.pending_decision = None
    now = datetime.now(UTC)
    for agent in task.agents:
        if agent.is_coordinator:
            agent.status = "completed"
            agent.completed_at = now
    _append_event(task, "task.completed", {"summary": summary})
    db.session.commit()
    return task


def stop_task(user_id: UUID, task_id: UUID) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.status = "cancelled"
    task.pending_decision = None
    now = datetime.now(UTC)
    for agent in task.agents:
        if agent.status in {"idle", "running", "waiting"}:
            agent.status = "cancelled"
            agent.completed_at = now
    _append_event(task, "task.cancelled", {})
    db.session.commit()
    return task


def fail_task(user_id: UUID, task_id: UUID, error_code: str) -> SwarmTask:
    task = _owned_task(user_id, task_id, lock=True)
    task.status = "failed"
    task.error_code = error_code[:500]
    _append_event(task, "task.failed", {"errorCode": task.error_code})
    db.session.commit()
    return task
