"""Explicit recorded-work publication, without changing native work or accounting."""

import sqlalchemy as sa
from alembic import op

revision = "0025_google_work_publication"
down_revision = "0024_google_publication"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "google_work_publication",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("work_id", sa.String(), nullable=False, unique=True),
        sa.Column("destination_id", sa.String(), sa.ForeignKey("google_calendar_destination.id"), nullable=False),
        sa.Column("event_id", sa.String(), nullable=False, unique=True),
        sa.Column("payload_json", sa.String(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("error_code", sa.String(), nullable=True),
        sa.Column("etag", sa.String(), nullable=True),
        sa.Column("next_attempt", sa.DateTime(), nullable=True),
    )


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM google_work_publication LIMIT 1")).first():
        raise RuntimeError("Work publication history exists; restore a matching backup instead.")
    op.drop_table("google_work_publication")
