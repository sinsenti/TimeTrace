"""Durable Google-origin work proposals; no existing work or authorization is reclassified."""

import sqlalchemy as sa
from alembic import op

revision = "0026_google_work_review"
down_revision = "0025_google_work_publication"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "google_work_review",
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), primary_key=True),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.Column("earlier_start", sa.DateTime()),
        sa.Column("sync_token", sa.String()),
        sa.Column("last_success", sa.DateTime()),
        sa.Column("next_attempt", sa.DateTime()),
        sa.Column("error_code", sa.String()),
        sa.Column("failure_count", sa.Integer(), nullable=False),
    )
    op.create_table(
        "google_work_proposal",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("source_id", sa.String(), sa.ForeignKey("google_calendar_source.id"), nullable=False),
        sa.Column("event_id", sa.String(), nullable=False),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=False),
        sa.Column("batch_id", sa.String(), nullable=False),
        sa.Column("material_json", sa.String(), nullable=False),
        sa.Column("etag", sa.String()),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("recorded_work_id", sa.String()),
        sa.Column("approved_token", sa.String()),
        sa.Column("deleted", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("source_id", "event_id"),
    )


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM google_work_proposal LIMIT 1")).first():
        raise RuntimeError("Work review history exists; restore a matching backup instead.")
    op.drop_table("google_work_proposal")
    op.drop_table("google_work_review")
