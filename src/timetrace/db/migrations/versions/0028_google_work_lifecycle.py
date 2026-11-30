"""Reviewed linked-work changes and durable fixed-event update/removal intents."""

import sqlalchemy as sa
from alembic import op

revision = "0028_google_work_lifecycle"
down_revision = "0027_google_plan_sync"
branch_labels = None
depends_on = None


def upgrade():
    for name in ("baseline_json", "local_title", "remote_json", "mutation_json"):
        op.add_column("google_work_publication", sa.Column(name, sa.String(), nullable=True))


def downgrade():
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM google_work_publication WHERE baseline_json IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Linked work review history exists; restore a matching backup instead.")
    for name in ("mutation_json", "remote_json", "local_title", "baseline_json"):
        op.drop_column("google_work_publication", name)
