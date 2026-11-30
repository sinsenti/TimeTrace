"""Ordinary plan titles and durable two-way review state; preserve work/history."""

import sqlalchemy as sa
from alembic import op

revision = "0027_google_plan_sync"
down_revision = "0026_google_work_review"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("scheduled_session", sa.Column("title", sa.String(), nullable=True))
    for name, column_type in (
        ("next_attempt", sa.DateTime()),
        ("last_success", sa.DateTime()),
        ("error_code", sa.String()),
    ):
        op.add_column("google_calendar_destination", sa.Column(name, column_type, nullable=True))
    with op.batch_alter_table(
        "google_plan_publication", naming_convention={"uq": "uq_%(table_name)s_%(column_0_name)s"}
    ) as batch:
        batch.add_column(sa.Column("origin", sa.String(), nullable=False, server_default="native"))
        batch.add_column(sa.Column("conflict_json", sa.String(), nullable=True))
        batch.drop_constraint("uq_google_plan_publication_event_id", type_="unique")
        batch.create_unique_constraint("uq_google_plan_destination_event", ["destination_id", "event_id"])


def downgrade():
    db = op.get_bind()
    if (
        db.execute(sa.text("SELECT 1 FROM google_plan_publication LIMIT 1")).first()
        or db.execute(sa.text("SELECT 1 FROM scheduled_session WHERE title IS NOT NULL LIMIT 1")).first()
    ):
        raise RuntimeError("Plan sync history exists; restore a matching backup instead.")
    with op.batch_alter_table("google_plan_publication") as batch:
        batch.drop_constraint("uq_google_plan_destination_event", type_="unique")
        batch.create_unique_constraint("uq_google_plan_publication_event_id", ["event_id"])
        batch.drop_column("origin")
        batch.drop_column("conflict_json")
    for name in ("next_attempt", "last_success", "error_code"):
        op.drop_column("google_calendar_destination", name)
    op.drop_column("scheduled_session", "title")
