SWARM_DECISION_MODES = ("user", "coordinator")
TERMINAL_TASK_STATUSES = frozenset(("completed", "failed", "cancelled"))
ACTIVE_TASK_STATUSES = frozenset(("clarifying", "ready_to_run", "running", "waiting_user"))
SWARM_TASK_STATUSES = ACTIVE_TASK_STATUSES | TERMINAL_TASK_STATUSES

TERMINAL_AGENT_STATUSES = frozenset(("completed", "failed", "cancelled"))
ACTIVE_AGENT_STATUSES = frozenset(("idle", "running", "waiting"))
SWARM_AGENT_STATUSES = ACTIVE_AGENT_STATUSES | TERMINAL_AGENT_STATUSES
FILE_OPERATIONS = frozenset(("added", "modified", "deleted"))

# Declarative (model_attr, json_key, value_kind, writable) table shared by serializer and mutator.
AGENT_FIELDS: tuple[tuple[str, str, str, bool], ...] = (
    ("id", "id", "uuid", False),
    ("task_id", "taskId", "uuid", False),
    ("parent_agent_id", "parentAgentId", "opt_uuid", False),
    ("conversation_id", "conversationId", "opt_uuid", False),
    ("role", "role", "str", False),
    ("prompt", "prompt", "str", False),
    ("is_coordinator", "isCoordinator", "bool", False),
    ("needs_browser", "needsBrowser", "bool", False),
    ("model_id", "modelId", "opt_uuid", False),
    ("status", "status", "agent_status", True),
    ("sandbox_path", "sandboxPath", "str", True),
    ("base_tree", "baseTree", "str", True),
    ("after_tree", "afterTree", "str", True),
    ("changed_files", "changedFiles", "file_changes", True),
    ("merged", "merged", "bool", True),
    ("summary", "summary", "opt_str", True),
    ("error_code", "errorCode", "opt_str", True),
    ("created_at", "createdAt", "datetime", False),
    ("completed_at", "completedAt", "opt_datetime", False),
)
