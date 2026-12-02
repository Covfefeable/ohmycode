from ...models import SwarmAgent, SwarmEvent, SwarmTask


def serialize_agent(agent: SwarmAgent) -> dict:
    return {
        "id": str(agent.id),
        "taskId": str(agent.task_id),
        "parentAgentId": str(agent.parent_agent_id) if agent.parent_agent_id else None,
        "conversationId": str(agent.conversation_id) if agent.conversation_id else None,
        "role": agent.role,
        "prompt": agent.prompt,
        "isCoordinator": agent.is_coordinator,
        "needsBrowser": agent.needs_browser,
        "modelId": str(agent.model_id) if agent.model_id else None,
        "status": agent.status,
        "sandboxPath": agent.sandbox_path,
        "baseTree": agent.base_tree,
        "afterTree": agent.after_tree,
        "changedFiles": agent.changed_files or [],
        "merged": agent.merged,
        "summary": agent.summary,
        "errorCode": agent.error_code,
        "createdAt": agent.created_at.isoformat(),
        "completedAt": agent.completed_at.isoformat() if agent.completed_at else None,
    }


def serialize_event(event: SwarmEvent) -> dict:
    return {
        "id": str(event.id),
        "taskId": str(event.task_id),
        "agentId": str(event.agent_id) if event.agent_id else None,
        "sequence": event.sequence,
        "eventType": event.event_type,
        "payload": event.payload or {},
        "createdAt": event.created_at.isoformat(),
    }


def serialize_task(task: SwarmTask, include_events: bool = True) -> dict:
    data = {
        "id": str(task.id),
        "projectId": str(task.project_id),
        "workspacePath": task.project.path,
        "title": task.title,
        "goal": task.goal,
        "status": task.status,
        "coordinatorModelId": str(task.coordinator_model_id) if task.coordinator_model_id else None,
        "reasoningEffort": task.reasoning_effort,
        "decisionMode": task.decision_mode,
        "enabledSkillIds": task.enabled_skill_ids or [],
        "enabledMcpIds": task.enabled_mcp_ids or [],
        "maxConcurrency": task.max_concurrency,
        "plan": task.plan_json,
        "pendingQuestions": task.pending_questions,
        "pendingDecision": task.pending_decision,
        "baseTree": task.base_tree,
        "summary": task.summary,
        "errorCode": task.error_code,
        "agents": [serialize_agent(agent) for agent in task.agents],
        "createdAt": task.created_at.isoformat(),
        "updatedAt": task.updated_at.isoformat(),
    }
    if include_events:
        data["events"] = [serialize_event(event) for event in task.events]
    return data
