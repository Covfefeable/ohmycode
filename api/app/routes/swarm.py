from functools import wraps
from uuid import UUID

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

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
    record_inbox_event,
    resolve_decision,
    serialize_agent,
    serialize_task,
    serialize_task_summary,
    spawn_agent,
    stop_task,
    update_agent,
)
from .device import current_device

swarm_bp = Blueprint("swarm", __name__)


def _uid() -> UUID:
    return UUID(str(get_jwt_identity()))


def _json_body(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        body = request.get_json(silent=True)
        if body is None:
            body = {}
        if not isinstance(body, dict):
            raise ServiceError("validation_error", 422)
        return fn(*args, payload=body, **kwargs)

    return wrapper


@swarm_bp.get("/tasks")
@jwt_required()
def handle_list_tasks():
    return jsonify([serialize_task_summary(task) for task in list_tasks(_uid())])


@swarm_bp.post("/tasks")
@jwt_required()
@_json_body
def handle_create_task(payload: dict):
    task = create_task(_uid(), payload, current_device())
    return jsonify(serialize_task(task)), 201


@swarm_bp.get("/tasks/<uuid:task_id>")
@jwt_required()
def handle_get_task(task_id: UUID):
    return jsonify(serialize_task(get_task(_uid(), task_id)))


@swarm_bp.delete("/tasks/<uuid:task_id>")
@jwt_required()
def handle_delete_task(task_id: UUID):
    delete_task(_uid(), task_id)
    return "", 204


@swarm_bp.post("/tasks/<uuid:task_id>/questions")
@jwt_required()
@_json_body
def handle_ask_questions(task_id: UUID, payload: dict):
    return jsonify(serialize_task(ask_questions(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/answers")
@jwt_required()
@_json_body
def handle_answer_questions(task_id: UUID, payload: dict):
    return jsonify(serialize_task(answer_questions(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/plan")
@jwt_required()
@_json_body
def handle_propose_plan(task_id: UUID, payload: dict):
    return jsonify(serialize_task(propose_plan(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/confirm")
@jwt_required()
@_json_body
def handle_confirm_plan(task_id: UUID, payload: dict):
    return jsonify(serialize_task(confirm_plan(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/decision")
@jwt_required()
@_json_body
def handle_ask_decision(task_id: UUID, payload: dict):
    return jsonify(serialize_task(ask_decision(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/decision/resolve")
@jwt_required()
@_json_body
def handle_resolve_decision(task_id: UUID, payload: dict):
    return jsonify(serialize_task(resolve_decision(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/inbox")
@jwt_required()
@_json_body
def handle_record_inbox(task_id: UUID, payload: dict):
    return jsonify(serialize_task(record_inbox_event(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/agents")
@jwt_required()
@_json_body
def handle_spawn_agent(task_id: UUID, payload: dict):
    return jsonify(serialize_agent(spawn_agent(_uid(), task_id, payload))), 201


@swarm_bp.patch("/agents/<uuid:agent_id>")
@jwt_required()
@_json_body
def handle_update_agent(agent_id: UUID, payload: dict):
    return jsonify(serialize_agent(update_agent(_uid(), agent_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/complete")
@jwt_required()
@_json_body
def handle_complete_task(task_id: UUID, payload: dict):
    return jsonify(serialize_task(complete_task(_uid(), task_id, payload)))


@swarm_bp.post("/tasks/<uuid:task_id>/stop")
@jwt_required()
def handle_stop_task(task_id: UUID):
    return jsonify(serialize_task(stop_task(_uid(), task_id)))


@swarm_bp.post("/tasks/<uuid:task_id>/fail")
@jwt_required()
@_json_body
def handle_fail_task(task_id: UUID, payload: dict):
    return jsonify(serialize_task(fail_task(_uid(), task_id, payload)))
