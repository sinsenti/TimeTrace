"""Explicit destination generations and publication consent; preserve all native history."""

import sqlalchemy as sa
from alembic import op

revision = "0024_google_publication"
down_revision = "0023_google_sync_progress"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "google_calendar_destination",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("source_id", sa.String(), sa.ForeignKey("google_calendar_source.id"), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "google_publication_preview",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("source_id", sa.String(), sa.ForeignKey("google_calendar_source.id"), nullable=False),
        sa.Column("snapshot_json", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("consumed", sa.Boolean(), nullable=False),
    )

    op.create_table(
        "google_plan_publication",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("plan_id", sa.String(), nullable=False, unique=True),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=False),
        sa.Column("event_id", sa.String(), nullable=False, unique=True),
        sa.Column("payload_json", sa.String(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("error_code", sa.String(), nullable=True),
        sa.Column("etag", sa.String(), nullable=True),
        sa.Column("next_attempt", sa.DateTime(), nullable=True),
    )


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM google_plan_publication LIMIT 1")).first():
        raise RuntimeError("Publication history exists; restore a matching backup instead.")
    op.drop_table("google_plan_publication")
    op.drop_table("google_publication_preview")
    op.drop_table("google_calendar_destination")
