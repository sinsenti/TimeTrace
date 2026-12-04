"""Remember starter dashboard installation separately from dashboard rows (#164)."""

import sqlalchemy as sa
from alembic import op

revision = "0035_dashboard_starters"
down_revision = "0034_local_all_day_events"
branch_labels = None
depends_on = None


def upgrade():
    state = op.create_table(
        "dashboard_starter_state",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("installed", sa.Boolean(), nullable=False),
        sa.Column("overview_id", sa.String(), nullable=True),
    )
    # A missing row is eligible for automatic installation. On an upgrade, even
    # an empty old workspace must explicitly opt in; the old schema cannot tell
    # us whether someone previously deleted their last dashboard.
    if not op.get_context().config.attributes.get("fresh_install"):
        op.bulk_insert(state, [{"id": 1, "installed": False}])


def downgrade():
    error = "Downgrade would lose starter installation history; restore a matching backup instead."
    if op.get_context().as_sql:
        raise RuntimeError(error)
    bind = op.get_bind()
    # Hold the SQLite writer until the emptiness check and DDL are done.
    bind.exec_driver_sql("UPDATE dashboard_starter_state SET id = id WHERE 0")
    if bind.scalar(sa.text("SELECT 1 FROM dashboard_starter_state LIMIT 1")):
        raise RuntimeError(error)
    op.drop_table("dashboard_starter_state")
