"""Add date-only informational event aggregates, separate from plans and recorded work."""

import sqlalchemy as sa
from alembic import op

revision = "0003_all_day_143"
down_revision = "0002_hosted_workspace_reads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "local_all_day_event",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
    )
    op.create_index("ix_local_all_day_event_start_date", "local_all_day_event", ["start_date"])


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
