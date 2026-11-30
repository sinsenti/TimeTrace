"""Durable local scope overlays; preserve the already staged occurrence checkpoint."""

import sqlalchemy as sa
from alembic import op

revision = "0030_google_plan_scope_overlays"
down_revision = "0029_google_plan_occurrences"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("google_plan_occurrence", sa.Column("local_overlay_id", sa.String(), nullable=True))
    op.create_table(
        "google_plan_scope_overlay",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=False),
        sa.Column("master_id", sa.String(), nullable=False),
        sa.Column("provider_cutoff", sa.DateTime(), nullable=False),
        sa.Column("provider_until", sa.DateTime(), nullable=True),
        sa.Column("native_task_id", sa.String(), nullable=True),
        sa.Column("native_cutoff", sa.DateTime(), nullable=True),
        sa.Column("native_until", sa.DateTime(), nullable=True),
        sa.Column("changes_json", sa.String(), nullable=False),
        sa.Column("reset", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM google_plan_scope_overlay LIMIT 1")).first():
        raise RuntimeError("Local scope history exists; restore a matching backup instead.")
    op.drop_table("google_plan_scope_overlay")
    op.drop_column("google_plan_occurrence", "local_overlay_id")
