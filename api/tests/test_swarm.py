from app import create_app
from app.extensions import db


def _register_headers(client):
    reg = client.post(
        "/api/auth/register",
        json={
            "email": "swarm@example.com",
            "displayName": "Swarm User",
            "password": "secret123",
        },
    )
    token = reg.get_json()["tokens"]["accessToken"]
    return {
        "Authorization": f"Bearer {token}",
        "X-OhMyCode-Device-Id": "device-1",
        "X-OhMyCode-Device-Name": "Desktop",
    }


def test_swarm_full_lifecycle_and_guards():
    app = create_app("testing")
    with app.app_context():
        db.create_all()

    with app.test_client() as client:
        headers = _register_headers(client)

        # Missing device header -> 422 device_required
        no_device = client.post(
            "/api/swarm/tasks",
            json={"goal": "Test", "workspacePath": "/tmp/demo"},
            headers={"Authorization": headers["Authorization"]},
        )
        assert no_device.status_code == 422
        assert no_device.get_json()["error"]["code"] == "device_required"

        # Invalid coordinatorModelId / maxConcurrency -> 422 validation_error
        bad_uuid = client.post(
            "/api/swarm/tasks",
            json={
                "goal": "Test",
                "workspacePath": "/tmp/demo",
                "coordinatorModelId": "not-a-uuid",
            },
            headers=headers,
        )
        assert bad_uuid.status_code == 422

        bad_conc = client.post(
            "/api/swarm/tasks",
            json={"goal": "Test", "workspacePath": "/tmp/demo", "maxConcurrency": 99},
            headers=headers,
        )
        assert bad_conc.status_code == 422

        created = client.post(
            "/api/swarm/tasks",
            json={
                "goal": "Build login page and backend API",
                "workspacePath": "/tmp/demo-project",
                "decisionMode": "coordinator",
                "enabledSkillIds": ["skill-1"],
                "enabledMcpIds": ["mcp-1"],
                "maxConcurrency": 1,
            },
            headers=headers,
        )
        assert created.status_code == 201
        task = created.get_json()
        task_id = task["id"]
        coordinator_id = task["agents"][0]["id"]

        # Clarifying questions & answers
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
            headers=headers,
        )
        assert asked.status_code == 200
        assert len(asked.get_json()["pendingQuestions"]) == 1

        answered = client.post(
            f"/api/swarm/tasks/{task_id}/answers",
            json={"answers": {"q1": "JWT"}},
            headers=headers,
        )
        assert answered.status_code == 200
        assert answered.get_json()["pendingQuestions"] is None

        # Propose & confirm plan
        proposed = client.post(
            f"/api/swarm/tasks/{task_id}/plan",
            json={"plan": {"summary": "Split frontend and backend", "steps": ["API", "UI"]}},
            headers=headers,
        )
        assert proposed.status_code == 200
        assert proposed.get_json()["status"] == "ready_to_run"

        confirmed = client.post(
            f"/api/swarm/tasks/{task_id}/confirm",
            json={"baseTree": "abc123"},
            headers=headers,
        )
        assert confirmed.status_code == 200
        assert confirmed.get_json()["status"] == "running"

        # Server-side inbox persistence
        inbox = client.post(
            f"/api/swarm/tasks/{task_id}/inbox",
            json={"source": "user", "content": "Prioritize JWT refresh"},
            headers=headers,
        )
        assert inbox.status_code == 200

        # Spawn first worker (maxConcurrency = 1)
        worker = client.post(
            f"/api/swarm/tasks/{task_id}/agents",
            json={
                "role": "Backend Engineer",
                "prompt": "Implement /api/login",
                "batchId": "turn-1:tool-batch-1",
                "parentAgentId": coordinator_id,
                "needsBrowser": True,
            },
            headers=headers,
        )
        assert worker.status_code == 201
        worker_data = worker.get_json()
        assert worker_data["spawnBatchId"] == "turn-1:tool-batch-1"
        reloaded = client.get(f"/api/swarm/tasks/{task_id}", headers=headers).get_json()
        reloaded_worker = next(a for a in reloaded["agents"] if a["id"] == worker_data["id"])
        assert reloaded_worker["spawnBatchId"] == "turn-1:tool-batch-1"

        # Second concurrent worker exceeds maxConcurrency=1 -> 409 concurrency_limit_reached
        over_limit = client.post(
            f"/api/swarm/tasks/{task_id}/agents",
            json={"role": "Second Worker", "prompt": "Extra"},
            headers=headers,
        )
        assert over_limit.status_code == 409
        assert over_limit.get_json()["error"]["code"] == "concurrency_limit_reached"

        # Invalid agent status / changedFiles -> 422
        bad_patch = client.patch(
            f"/api/swarm/agents/{worker_data['id']}",
            json={"status": "bogus_state"},
            headers=headers,
        )
        assert bad_patch.status_code == 422

        bad_files = client.patch(
            f"/api/swarm/agents/{worker_data['id']}",
            json={"changedFiles": "not-a-list"},
            headers=headers,
        )
        assert bad_files.status_code == 422

        # Complete worker
        updated = client.patch(
            f"/api/swarm/agents/{worker_data['id']}",
            json={
                "status": "completed",
                "afterTree": "def456",
                "changedFiles": [{"path": "api/login.py", "operation": "added"}],
                "summary": "Implemented login endpoint",
            },
            headers=headers,
        )
        assert updated.status_code == 200
        assert updated.get_json()["completedAt"] is not None

        # Terminal state guard on worker
        rejected = client.patch(
            f"/api/swarm/agents/{worker_data['id']}",
            json={"status": "failed", "errorCode": "turn_already_running"},
            headers=headers,
        )
        assert rejected.status_code == 409
        assert rejected.get_json()["error"]["code"] == "agent_terminal_state"

        # Merged flag still updatable on completed worker
        merged = client.patch(
            f"/api/swarm/agents/{worker_data['id']}",
            json={"merged": True},
            headers=headers,
        )
        assert merged.status_code == 200
        assert merged.get_json()["merged"] is True

        # User decision pause & resolve
        paused = client.post(
            f"/api/swarm/tasks/{task_id}/decision",
            json={"decision": {"title": "Merge conflict", "options": ["Keep A", "Keep B"]}},
            headers=headers,
        )
        assert paused.status_code == 200
        assert paused.get_json()["status"] == "waiting_user"

        resolved = client.post(
            f"/api/swarm/tasks/{task_id}/decision/resolve",
            json={"resolution": {"choice": "Keep A"}},
            headers=headers,
        )
        assert resolved.status_code == 200
        assert resolved.get_json()["status"] == "running"

        # Complete task
        done = client.post(
            f"/api/swarm/tasks/{task_id}/complete",
            json={"summary": "All workstreams merged"},
            headers=headers,
        )
        assert done.status_code == 200
        done_data = done.get_json()
        assert done_data["status"] == "completed"
        sequences = [ev["sequence"] for ev in done_data["events"]]
        assert sequences == list(range(1, len(sequences) + 1))

        # Terminal task cannot be overwritten by fail_task or stop_task -> 409
        overwrite_fail = client.post(
            f"/api/swarm/tasks/{task_id}/fail",
            json={"errorCode": "late_error"},
            headers=headers,
        )
        assert overwrite_fail.status_code == 409
        assert overwrite_fail.get_json()["error"]["code"] == "invalid_task_state"

        # Summary list omits agent N+1 payloads
        listed = client.get("/api/swarm/tasks", headers=headers)
        assert listed.status_code == 200
        summary_item = next(item for item in listed.get_json() if item["id"] == task_id)
        assert summary_item["agents"] == []
        assert "events" not in summary_item

        deleted = client.delete(f"/api/swarm/tasks/{task_id}", headers=headers)
        assert deleted.status_code == 204
