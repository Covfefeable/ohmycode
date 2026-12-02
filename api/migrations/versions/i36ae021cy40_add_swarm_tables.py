"""Add swarm_tasks, swarm_agents, and swarm_events tables."""

import sqlalchemy as sa
from alembic import op

revision = "i36ae021cy40"
down_revision = "h25zd910bx39"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "swarm_tasks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(200), nullable=False, server_default="New swarm"),
        sa.Column("goal", sa.Text(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="clarifying"),
        sa.Column("coordinator_model_id", sa.Uuid(), sa.ForeignKey("model_configurations.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reasoning_effort", sa.String(100), nullable=False, server_default=""),
        sa.Column("decision_mode", sa.String(32), nullable=False, server_default="user"),
        sa.Column("enabled_skill_ids", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("enabled_mcp_ids", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("max_concurrency", sa.Integer(), nullable=False, server_default="4"),
        sa.Column("plan_json", sa.JSON(), nullable=True),
        sa.Column("pending_questions", sa.JSON(), nullable=True),
        sa.Column("base_tree", sa.String(64), nullable=False, server_default=""),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("error_code", sa.String(500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_swarm_tasks_user_id", "swarm_tasks", ["user_id"])
    op.create_index("ix_swarm_tasks_project_id", "swarm_tasks", ["project_id"])
    op.create_index("ix_swarm_tasks_status", "swarm_tasks", ["status"])

    op.create_table(
        "swarm_agents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("swarm_tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("parent_agent_id", sa.Uuid(), sa.ForeignKey("swarm_agents.id", ondelete="SET NULL"), nullable=True),
        sa.Column("conversation_id", sa.Uuid(), sa.ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True),
        sa.Column("role", sa.String(120), nullable=False),
        sa.Column("prompt", sa.Text(), nullable=False, server_default=""),
        sa.Column("is_coordinator", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("needs_browser", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("model_id", sa.Uuid(), sa.ForeignKey("model_configurations.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(32), nullable=False, server_default="idle"),
        sa.Column("sandbox_path", sa.String(500), nullable=False, server_default=""),
        sa.Column("base_tree", sa.String(64), nullable=False, server_default=""),
        sa.Column("after_tree", sa.String(64), nullable=False, server_default=""),
        sa.Column("changed_files", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("merged", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("error_code", sa.String(500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_swarm_agents_task_id", "swarm_agents", ["task_id"])
    op.create_index("ix_swarm_agents_parent_agent_id", "swarm_agents", ["parent_agent_id"])
    op.create_index("ix_swarm_agents_conversation_id", "swarm_agents", ["conversation_id"])
    op.create_index("ix_swarm_agents_status", "swarm_agents", ["status"])

    op.create_table(
        "swarm_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("swarm_tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("agent_id", sa.Uuid(), sa.ForeignKey("swarm_agents.id", ondelete="SET NULL"), nullable=True),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("event_type", sa.String(64), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_swarm_events_task_id", "swarm_events", ["task_id"])
    op.create_index("ix_swarm_events_agent_id", "swarm_events", ["agent_id"])
    op.create_index("ix_swarm_events_sequence", "swarm_events", ["sequence"])
    op.create_index("ix_swarm_events_event_type", "swarm_events", ["event_type"])


def downgrade() -> None:
    op.drop_table("swarm_events")
    op.drop_table("swarm_agents")
    op.drop_table("swarm_tasks")
