"""Add unique task event sequence constraint and pending_decision column."""

import sqlalchemy as sa
from alembic import op

revision = "k58cg243ea62"
down_revision = "j47bf132dz51"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("swarm_tasks", sa.Column("pending_decision", sa.JSON(), nullable=True))
    op.execute(
        """
        WITH ranked AS (
            SELECT id,
                   ROW_NUMBER() OVER (PARTITION BY task_id ORDER BY sequence, created_at, id) AS rn
            FROM swarm_events
        )
        UPDATE swarm_events AS e
        SET sequence = ranked.rn
        FROM ranked
        WHERE e.id = ranked.id AND e.sequence <> ranked.rn
        """
    )
    op.create_unique_constraint(
        "uq_swarm_events_task_sequence",
        "swarm_events",
        ["task_id", "sequence"],
    )


def downgrade() -> None:
    op.drop_constraint("uq_swarm_events_task_sequence", "swarm_events", type_="unique")
    op.drop_column("swarm_tasks", "pending_decision")
