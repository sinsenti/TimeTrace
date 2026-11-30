"""Version task goal directions and permit zero-duration caps."""

import sqlalchemy as sa
from alembic import op

revision = "0033_goal_direction"
down_revision = "0032_google_calendar_actions"
branch_labels = None
depends_on = None

_TABLE = "goal_settings_version"
_MAX_TARGET = "target_seconds <= 1.7976931348623157e308"


def _restore_append_only_triggers():
    # SQLite drops the old table's triggers during the Alembic batch copy.
    for action in ("UPDATE", "DELETE"):
        op.execute(
            f"CREATE TRIGGER {_TABLE}_no_{action.lower()} BEFORE {action} ON {_TABLE} "
            "BEGIN SELECT RAISE(ABORT, 'Personal goal history is append-only'); END"
        )


def upgrade():
    with op.batch_alter_table(_TABLE, recreate="always") as batch:
        batch.add_column(sa.Column("direction", sa.String(), nullable=False, server_default="at_least"))
        batch.drop_constraint("ck_goal_target", type_="check")
        batch.create_check_constraint("ck_goal_direction", "direction IN ('at_least', 'at_most')")
        batch.create_check_constraint(
            "ck_goal_target", f"target_seconds >= 0 AND {_MAX_TARGET} AND (direction = 'at_most' OR target_seconds > 0)"
        )
    _restore_append_only_triggers()


def downgrade():
    if op.get_bind().execute(sa.text(f"SELECT 1 FROM {_TABLE} WHERE direction = 'at_most' LIMIT 1")).first():
        raise RuntimeError("Cannot downgrade while at-most goal history exists; restore a pre-upgrade backup instead")
    with op.batch_alter_table(_TABLE, recreate="always") as batch:
        batch.drop_constraint("ck_goal_direction", type_="check")
        batch.drop_constraint("ck_goal_target", type_="check")
        batch.create_check_constraint("ck_goal_target", f"target_seconds > 0 AND {_MAX_TARGET}")
        batch.drop_column("direction")
    _restore_append_only_triggers()
