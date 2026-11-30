"""Opt-in read-only Google connection, separate from all native records."""

import sqlalchemy as sa
from alembic import op

revision = "0021_google_calendar_import"
down_revision = "0020_personal_goals"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "google_calendar_connection",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("slot", sa.Integer(), nullable=False, unique=True),
        sa.Column("account_id", sa.String(), nullable=True),
        sa.Column("email", sa.String(), nullable=True),
        sa.Column("credentials_encrypted", sa.String(), nullable=True),
        sa.Column("pending_encrypted", sa.String(), nullable=True),
    )

    op.create_table(
        "google_calendar_source",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("account_id", sa.String(), nullable=False),
        sa.Column("calendar_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("access_role", sa.String(), nullable=False),
        sa.Column("selected", sa.Boolean(), nullable=False),
        sa.Column("stale", sa.Boolean(), nullable=False),
        sa.Column("last_success", sa.DateTime(), nullable=True),
        sa.Column("error_code", sa.String(), nullable=True),
        sa.UniqueConstraint("account_id", "calendar_id"),
    )
    op.create_table(
        "google_timed_event",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("source_id", sa.String(), sa.ForeignKey("google_calendar_source.id"), nullable=False),
        sa.Column("event_id", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("start_time", sa.DateTime(), nullable=False),
        sa.Column("end_time", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("source_id", "event_id"),
    )
    op.create_index("ix_google_timed_event_source_id", "google_timed_event", ["source_id"])


def downgrade():
    op.drop_index("ix_google_timed_event_source_id", table_name="google_timed_event")
    op.drop_table("google_timed_event")
    op.drop_table("google_calendar_source")
    op.drop_table("google_calendar_connection")
