"""Optional personal goal settings and DB-only receipts; no target backfill."""

import sqlalchemy as sa
from alembic import op

revision = "0005_focus_goals_150"
down_revision = "0003_preferences_151"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "goal_reporting_context",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("revision", sa.Integer(), nullable=False, unique=True),
        sa.Column("timezone", sa.String(), nullable=False),
        sa.Column("first_day_of_week", sa.Integer(), nullable=False),
        sa.Column("effective_at", sa.String(), nullable=False),
        sa.Column("effective_day_start", sa.String(), nullable=False),
        sa.Column("effective_week_start", sa.String(), nullable=False),
    )
    op.create_table(
        "goal_definition",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("owner_key", sa.String(), nullable=False),
        sa.Column("cadence", sa.String(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("owner_key", "cadence"),
        sa.CheckConstraint("cadence IN ('day', 'week', 'total')", name="ck_goal_cadence"),
        sa.CheckConstraint("owner_key != 'global' OR cadence != 'total'", name="ck_no_global_total_goal"),
    )
    op.create_table(
        "goal_settings_version",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("goal_id", sa.String(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("effective_period_start", sa.String(), nullable=False),
        sa.Column("context_revision", sa.Integer(), nullable=False),
        sa.Column("target_seconds", sa.Float(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("include_descendants", sa.Boolean(), nullable=False),
        sa.Column("timezone", sa.String(), nullable=False),
        sa.Column("first_day_of_week", sa.Integer(), nullable=False),
        sa.Column("start_date", sa.String(), nullable=True),
        sa.UniqueConstraint("goal_id", "revision"),
        sa.CheckConstraint("target_seconds > 0 AND target_seconds <= 1.7976931348623157e308", name="ck_goal_target"),
    )
    op.create_index("ix_goal_settings_version_goal_id", "goal_settings_version", ["goal_id"])
    op.create_table(
        "goal_settings_receipt",
        sa.Column("operation_id", sa.String(), primary_key=True),
        sa.Column("payload", sa.String(), nullable=False),
        sa.Column("response", sa.String(), nullable=False),
    )
    op.add_column(
        "goal_settings_version", sa.Column("direction", sa.String(), nullable=False, server_default="at_least")
    )
    op.drop_constraint("ck_goal_target", "goal_settings_version", type_="check")
    op.create_check_constraint(
        "ck_goal_target",
        "goal_settings_version",
        "target_seconds >= 0 AND target_seconds <= 1.7976931348623157e308 "
        "AND (direction = 'at_most' OR target_seconds > 0)",
    )
    op.create_check_constraint("ck_goal_direction", "goal_settings_version", "direction IN ('at_least', 'at_most')")
    op.execute("""CREATE FUNCTION reject_goal_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Personal goal history is append-only'; END $$""")
    for table in ("goal_settings_version", "goal_reporting_context", "goal_settings_receipt"):
        op.execute(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION reject_goal_history_change()"
        )


def downgrade():
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
