"""Privacy-safe sync presentation state, independent from domain decisions."""

import sqlalchemy as sa
from alembic import op

revision = "0032_google_calendar_actions"
down_revision = "0031_google_plan_series"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "google_calendar_action",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("account_id", sa.String(), nullable=False),
        sa.Column("action_key", sa.String(), nullable=False),
        sa.Column("item_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("target_id", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("revision", sa.String(), nullable=False),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=True),
        sa.Column("dismissed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("account_id", "action_key"),
    )


def downgrade():
    op.drop_table("google_calendar_action")
