from urllib.parse import unquote
from uuid import UUID

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from ..services.devices import DeviceContext
from ..services.errors import ServiceError
from ..services.swarm import (
    answer_questions,
    ask_decision,
    ask_questions,
    complete_task,
    confirm_plan,
    create_task,
    delete_task,
    fail_task,
    get_task,
    list_tasks,
    propose_plan,
    resolve_decision,
    serialize_agent,
    serialize_task,
    spawn_agent,
    stop_task,
    update_agent,
)

swarm_bp = Blueprint("swarm", __name__)


def _uid() -> UUID:
    return UUID(str(get_jwt_identity()))


def _uuid(value: str) -> UUID:
    try:
        return UUID(value)
    except ValueError as err:
        raise ServiceError("not_found", 404) from err


@swarm_bp.get("/tasks")
@jwt_required()
def handle_list_tasks():
    return jsonify([serialize_task(task, include_events=False) for task in list_tasks(_uid())])


@swarm_bp.post("/tasks")
@jwt_required()
def handle_create_task():
    device = DeviceContext(
        id=request.headers.get("X-OhMyCode-Device-Id", "default").strip()[:64] or "default",
        name=unquote(request.headers.get("X-OhMyCode-Device-Name", "Desktop")).strip()[:255]
        or "Desktop",
    )
    task = create_task(_uid(), request.get_json(silent=True) or {}, device)
    return jsonify(serialize_task(task)), 201


@swarm_bp.get("/tasks/<task_id>")
@jwt_required()
def handle_get_task(task_id: str):
    return jsonify(serialize_task(get_task(_uid(), _uuid(task_id))))


@swarm_bp.delete("/tasks/<task_id>")
@jwt_required()
def handle_delete_task(task_id: str):
    delete_task(_uid(), _uuid(task_id))
    return "", 204


@swarm_bp.post("/tasks/<task_id>/questions")
@jwt_required()
def handle_ask_questions(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = ask_questions(_uid(), _uuid(task_id), payload.get("questions") or [])
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/answers")
@jwt_required()
def handle_answer_questions(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = answer_questions(_uid(), _uuid(task_id), payload.get("answers") or {})
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/plan")
@jwt_required()
def handle_propose_plan(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = propose_plan(_uid(), _uuid(task_id), payload.get("plan") or {})
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/confirm")
@jwt_required()
def handle_confirm_plan(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = confirm_plan(_uid(), _uuid(task_id), str(payload.get("baseTree") or ""))
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/decision")
@jwt_required()
def handle_ask_decision(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = ask_decision(_uid(), _uuid(task_id), payload.get("decision") or {})
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/decision/resolve")
@jwt_required()
def handle_resolve_decision(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = resolve_decision(_uid(), _uuid(task_id), payload.get("resolution") or {})
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/agents")
@jwt_required()
def handle_spawn_agent(task_id: str):
    agent = spawn_agent(_uid(), _uuid(task_id), request.get_json(silent=True) or {})
    return jsonify(serialize_agent(agent)), 201


@swarm_bp.patch("/agents/<agent_id>")
@jwt_required()
def handle_update_agent(agent_id: str):
    agent = update_agent(_uid(), _uuid(agent_id), request.get_json(silent=True) or {})
    return jsonify(serialize_agent(agent))


@swarm_bp.post("/tasks/<task_id>/complete")
@jwt_required()
def handle_complete_task(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = complete_task(_uid(), _uuid(task_id), str(payload.get("summary") or ""))
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/stop")
@jwt_required()
def handle_stop_task(task_id: str):
    task = stop_task(_uid(), _uuid(task_id))
    return jsonify(serialize_task(task))


@swarm_bp.post("/tasks/<task_id>/fail")
@jwt_required()
def handle_fail_task(task_id: str):
    payload = request.get_json(silent=True) or {}
    task = fail_task(_uid(), _uuid(task_id), str(payload.get("errorCode") or "swarm_failed"))
    return jsonify(serialize_task(task))
