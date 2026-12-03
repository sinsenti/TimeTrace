"""Persist structured dashboards/widgets on hosted PostgreSQL (#152)."""

import sqlalchemy as sa
from alembic import op

revision = "0006_statistics_152"
down_revision = "0005_focus_goals_150"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "dashboard",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("is_seeded", sa.Boolean(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_dashboard_slug", "dashboard", ["slug"], unique=True)

    op.create_table(
        "dashboardwidget",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("dashboard_id", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("width", sa.String(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("spec_json", sa.String(), nullable=False),
        sa.Column("seed_key", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(
            ["dashboard_id"],
            ["dashboard.id"],
            name="fk_dashboardwidget_dashboard",
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_dashboardwidget_dashboard_id", "dashboardwidget", ["dashboard_id"])


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
