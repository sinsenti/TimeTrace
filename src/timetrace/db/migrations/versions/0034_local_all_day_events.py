"""Persist TimeTrace-owned date-only events."""

import sqlalchemy as sa
from alembic import op

revision = "0034_local_all_day_events"
down_revision = "0033_goal_direction"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "local_all_day_event",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date()),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
    )
    op.create_index("ix_local_all_day_event_start_date", "local_all_day_event", ["start_date"])


def downgrade():
    op.drop_table("local_all_day_event")
