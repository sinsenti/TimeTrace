"""Remember starter dashboard installation separately from dashboard rows (#164)."""

import sqlalchemy as sa
from alembic import op

revision = "0008_dashboard_starters"
down_revision = "0007_task_launcher_161"
branch_labels = None
depends_on = None


def upgrade():
    state = op.create_table(
        "dashboard_starter_state",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("installed", sa.Boolean(), nullable=False),
        sa.Column("overview_id", sa.String(), nullable=True),
    )
    if not op.get_context().config.attributes.get("fresh_install"):
        op.bulk_insert(state, [{"id": 1, "installed": False}])


def downgrade():
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
