"""Provider-backed occurrence context and explicit local-only policy; no native backfill."""

import sqlalchemy as sa
from alembic import op

revision = "0029_google_plan_occurrences"
down_revision = "0028_google_work_lifecycle"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "google_plan_occurrence",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=False),
        sa.Column("event_id", sa.String(), nullable=False),
        sa.Column("master_id", sa.String(), nullable=False),
        sa.Column("anchor", sa.DateTime(), nullable=True),
        sa.Column("event_json", sa.String(), nullable=False),
        sa.Column("master_json", sa.String(), nullable=False),
        sa.Column("read_only_reason", sa.String(), nullable=True),
        sa.Column("plan_id", sa.String(), nullable=True),
        sa.Column("local_only", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.UniqueConstraint("destination_id", "event_id", name="uq_google_plan_occurrence_source"),
    )


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM google_plan_occurrence WHERE plan_id IS NOT NULL LIMIT 1")).first():
        raise RuntimeError("Linked recurring plan history exists; restore a matching backup instead.")
    op.drop_table("google_plan_occurrence")
