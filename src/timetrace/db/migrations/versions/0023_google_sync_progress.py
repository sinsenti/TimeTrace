"""Durable read-only progress; never changes native records or imported identities."""

import sqlalchemy as sa
from alembic import op

revision = "0023_google_sync_progress"
down_revision = "0022_google_event_shapes"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "google_calendar_connection", sa.Column("paused", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.add_column(
        "google_calendar_connection", sa.Column("days_back", sa.Integer(), nullable=False, server_default="30")
    )
    op.add_column(
        "google_calendar_connection", sa.Column("days_ahead", sa.Integer(), nullable=False, server_default="90")
    )
    for name in ("query_start", "query_end", "coverage_start", "coverage_end", "next_attempt"):
        op.add_column("google_calendar_source", sa.Column(name, sa.DateTime(), nullable=True))
    op.add_column("google_calendar_source", sa.Column("sync_token", sa.String(), nullable=True))
    op.add_column(
        "google_calendar_source", sa.Column("failure_count", sa.Integer(), nullable=False, server_default="0")
    )


def downgrade():
    for name in (
        "failure_count",
        "sync_token",
        "next_attempt",
        "coverage_end",
        "coverage_start",
        "query_end",
        "query_start",
    ):
        op.drop_column("google_calendar_source", name)
    for name in ("days_ahead", "days_back", "paused"):
        op.drop_column("google_calendar_connection", name)
