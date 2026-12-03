"""Add event_seq counter column to swarm_tasks."""

import sqlalchemy as sa
from alembic import op

revision = "l69dh354fb73"
down_revision = "k58cg243ea62"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "swarm_tasks",
        sa.Column("event_seq", sa.Integer(), nullable=False, server_default="0"),
    )
    op.execute(
        """
        UPDATE swarm_tasks AS t
        SET event_seq = COALESCE(
            (SELECT MAX(e.sequence) FROM swarm_events AS e WHERE e.task_id = t.id),
            0
        )
        """
    )


def downgrade() -> None:
    op.drop_column("swarm_tasks", "event_seq")
