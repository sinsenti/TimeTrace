"""Native recurring master identities, without materializing occurrences."""

import sqlalchemy as sa
from alembic import op

revision = "0031_google_plan_series"
down_revision = "0030_google_plan_scope_overlays"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "google_plan_scope_overlay", sa.Column("local_only", sa.Boolean(), nullable=False, server_default=sa.true())
    )
    op.create_table(
        "google_plan_series",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("task_id", sa.String(), nullable=True, unique=True),
        sa.Column("occurrence_id", sa.String(), nullable=True),
        sa.Column("native_anchor", sa.DateTime(), nullable=True),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=False),
        sa.Column("event_id", sa.String(), nullable=False),
        sa.Column("payload_json", sa.String(), nullable=False),
        sa.Column("native_json", sa.String(), nullable=False),
        sa.Column("mutation_json", sa.String(), nullable=True),
        sa.Column("state", sa.String(), nullable=False, server_default="pending"),
        sa.Column("error_code", sa.String(), nullable=True),
        sa.Column("etag", sa.String(), nullable=True),
        sa.Column("next_attempt", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("destination_id", "event_id"),
    )


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM google_plan_series LIMIT 1")).first():
        raise RuntimeError("Native master identity exists; restore a matching backup instead.")
    op.drop_table("google_plan_series")
    op.drop_column("google_plan_scope_overlay", "local_only")
