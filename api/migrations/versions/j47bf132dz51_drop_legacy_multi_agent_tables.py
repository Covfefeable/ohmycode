"""Drop legacy multi-agent tables replaced by swarm tables."""

from alembic import op

revision = "j47bf132dz51"
down_revision = "i36ae021cy40"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in [
        "workspace_changes",
        "multi_agent_messages",
        "multi_agent_nodes",
        "multi_agent_tasks",
        "multi_agents",
    ]:
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")


def downgrade() -> None:
    pass
