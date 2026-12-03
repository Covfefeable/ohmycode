from datetime import datetime
from typing import Any
from uuid import UUID

from ...models import SwarmAgent, SwarmEvent, SwarmTask
from .constants import AGENT_FIELDS


def _format_value(value: Any, kind: str) -> Any:
    if value is None:
        return None
    if kind in {"uuid", "opt_uuid"} and isinstance(value, UUID):
        return str(value)
    if kind in {"datetime", "opt_datetime"} and isinstance(value, datetime):
        return value.isoformat()
    return value


def serialize_agent(agent: SwarmAgent) -> dict[str, Any]:
    return {
        **{
            json_key: _format_value(getattr(agent, attr), kind)
            for attr, json_key, kind, _writable in AGENT_FIELDS
        },
        "spawnBatchId": next(
            (
                event.payload.get("batchId", "")
                for event in agent.task.events
                if event.agent_id == agent.id and event.event_type == "agent.spawned"
            ),
            "",
        ),
    }


def serialize_event(event: SwarmEvent) -> dict[str, Any]:
    return {
        "id": str(event.id),
        "taskId": str(event.task_id),
        "agentId": str(event.agent_id) if event.agent_id else None,
        "sequence": event.sequence,
        "eventType": event.event_type,
        "payload": event.payload,
        "createdAt": event.created_at.isoformat(),
    }


def serialize_task_summary(task: SwarmTask) -> dict[str, Any]:
    return {
        "id": str(task.id),
        "projectId": str(task.project_id),
        "workspacePath": task.project.path,
        "title": task.title,
        "goal": task.goal,
        "status": task.status,
        "coordinatorModelId": str(task.coordinator_model_id) if task.coordinator_model_id else None,
        "reasoningEffort": task.reasoning_effort,
        "decisionMode": task.decision_mode,
        "enabledSkillIds": task.enabled_skill_ids,
        "enabledMcpIds": task.enabled_mcp_ids,
        "maxConcurrency": task.max_concurrency,
        "plan": task.plan_json,
        "pendingQuestions": task.pending_questions,
        "pendingDecision": task.pending_decision,
        "baseTree": task.base_tree,
        "summary": task.summary,
        "errorCode": task.error_code,
        "agents": [],
        "createdAt": task.created_at.isoformat(),
        "updatedAt": task.updated_at.isoformat(),
    }


def serialize_task(task: SwarmTask) -> dict[str, Any]:
    data = serialize_task_summary(task)
    data["agents"] = [serialize_agent(agent) for agent in task.agents]
    data["events"] = [serialize_event(event) for event in task.events]
    return data
