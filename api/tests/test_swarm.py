from app import create_app
from app.extensions import db


def test_swarm_full_lifecycle():
    app = create_app("testing")
    with app.app_context():
        db.create_all()

    with app.test_client() as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "email": "swarm@example.com",
                "displayName": "Swarm User",
                "password": "secret123",
            },
        )
        auth_headers = {"Authorization": f"Bearer {reg.get_json()['tokens']['accessToken']}"}
        _run_lifecycle(client, auth_headers)


def _run_lifecycle(client, auth_headers):
    created = client.post(
        "/api/swarm/tasks",
        json={
            "goal": "Build login page and backend API",
            "workspacePath": "/tmp/demo-project",
            "decisionMode": "coordinator",
            "enabledSkillIds": ["skill-1"],
            "enabledMcpIds": ["mcp-1"],
            "maxConcurrency": 3,
        },
        headers=auth_headers,
    )
    assert created.status_code == 201
    task = created.get_json()
    task_id = task["id"]
    assert task["status"] == "clarifying"
    assert task["decisionMode"] == "coordinator"
    assert task["enabledSkillIds"] == ["skill-1"]
    assert task["enabledMcpIds"] == ["mcp-1"]
    assert len(task["agents"]) == 1
    coordinator_id = task["agents"][0]["id"]
    assert task["agents"][0]["isCoordinator"] is True

    # Step 2: clarifying questions & answers
    asked = client.post(
        f"/api/swarm/tasks/{task_id}/questions",
        json={
            "questions": [
                {
                    "id": "q1",
                    "question": "Auth type?",
                    "options": ["JWT", "Session"],
                    "multiSelect": False,
                }
            ]
        },
        headers=auth_headers,
    )
    assert asked.status_code == 200
    assert len(asked.get_json()["pendingQuestions"]) == 1

    answered = client.post(
        f"/api/swarm/tasks/{task_id}/answers",
        json={"answers": {"q1": "JWT"}},
        headers=auth_headers,
    )
    assert answered.status_code == 200
    assert answered.get_json()["pendingQuestions"] is None

    # Step 3: propose & confirm plan
    proposed = client.post(
        f"/api/swarm/tasks/{task_id}/plan",
        json={"plan": {"summary": "Split frontend and backend", "steps": ["API", "UI"]}},
        headers=auth_headers,
    )
    assert proposed.status_code == 200
    assert proposed.get_json()["status"] == "ready_to_run"

    confirmed = client.post(
        f"/api/swarm/tasks/{task_id}/confirm",
        json={"baseTree": "abc123"},
        headers=auth_headers,
    )
    assert confirmed.status_code == 200
    assert confirmed.get_json()["status"] == "running"
    assert confirmed.get_json()["baseTree"] == "abc123"

    # Dynamic parallel agent spawn & update
    worker = client.post(
        f"/api/swarm/tasks/{task_id}/agents",
        json={
            "role": "Backend Engineer",
            "prompt": "Implement /api/login",
            "parentAgentId": coordinator_id,
            "needsBrowser": True,
        },
        headers=auth_headers,
    )
    assert worker.status_code == 201
    worker_data = worker.get_json()
    assert worker_data["needsBrowser"] is True
    assert worker_data["parentAgentId"] == coordinator_id

    updated = client.patch(
        f"/api/swarm/agents/{worker_data['id']}",
        json={
            "status": "completed",
            "afterTree": "def456",
            "changedFiles": [{"path": "api/login.py", "operation": "added"}],
            "summary": "Implemented login endpoint",
        },
        headers=auth_headers,
    )
    assert updated.status_code == 200
    assert updated.get_json()["completedAt"] is not None

    # Terminal state protection: completed worker cannot be overwritten to failed
    rejected = client.patch(
        f"/api/swarm/agents/{worker_data['id']}",
        json={"status": "failed", "errorCode": "turn_already_running"},
        headers=auth_headers,
    )
    assert rejected.status_code == 409
    assert rejected.get_json()["error"]["code"] == "agent_terminal_state"

    # Merged flag can still be marked on a completed worker
    merged = client.patch(
        f"/api/swarm/agents/{worker_data['id']}",
        json={"merged": True},
        headers=auth_headers,
    )
    assert merged.status_code == 200
    assert merged.get_json()["merged"] is True
    assert merged.get_json()["status"] == "completed"

    # User decision pause & resolve
    paused = client.post(
        f"/api/swarm/tasks/{task_id}/decision",
        json={"decision": {"title": "Merge conflict", "options": ["Keep A", "Keep B"]}},
        headers=auth_headers,
    )
    assert paused.status_code == 200
    assert paused.get_json()["status"] == "waiting_user"
    assert paused.get_json()["pendingDecision"]["title"] == "Merge conflict"

    resolved = client.post(
        f"/api/swarm/tasks/{task_id}/decision/resolve",
        json={"resolution": {"choice": "Keep A"}},
        headers=auth_headers,
    )
    assert resolved.status_code == 200
    assert resolved.get_json()["status"] == "running"
    assert resolved.get_json()["pendingDecision"] is None

    # Complete task
    done = client.post(
        f"/api/swarm/tasks/{task_id}/complete",
        json={"summary": "All workstreams merged"},
        headers=auth_headers,
    )
    assert done.status_code == 200
    done_data = done.get_json()
    assert done_data["status"] == "completed"
    sequences = [ev["sequence"] for ev in done_data["events"]]
    assert sequences == list(range(1, len(sequences) + 1))

    # List & delete
    listed = client.get("/api/swarm/tasks", headers=auth_headers)
    assert listed.status_code == 200
    assert any(item["id"] == task_id for item in listed.get_json())

    deleted = client.delete(f"/api/swarm/tasks/{task_id}", headers=auth_headers)
    assert deleted.status_code == 204
