"""Preserve provider date-only ranges separately from timed instants."""

import sqlalchemy as sa
from alembic import op

revision = "0022_google_event_shapes"
down_revision = "0021_google_calendar_import"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("google_timed_event") as batch:
        batch.alter_column("start_time", existing_type=sa.DateTime(), nullable=True)
        batch.alter_column("end_time", existing_type=sa.DateTime(), nullable=True)
        batch.add_column(sa.Column("start_date", sa.Date(), nullable=True))
        batch.add_column(sa.Column("end_date", sa.Date(), nullable=True))
        batch.add_column(sa.Column("recurring_event_id", sa.String(), nullable=True))
        batch.add_column(sa.Column("original_start_time", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("original_start_date", sa.Date(), nullable=True))
        batch.create_check_constraint(
            "ck_google_event_interval",
            "(start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time "
            "AND start_date IS NULL AND end_date IS NULL) OR "
            "(start_date IS NOT NULL AND end_date IS NOT NULL AND end_date > start_date "
            "AND start_time IS NULL AND end_time IS NULL)",
        )


def downgrade():
    connection = op.get_bind()
    if connection.execute(
        sa.text(
            "SELECT 1 FROM google_timed_event WHERE start_date IS NOT NULL OR recurring_event_id IS NOT NULL LIMIT 1"
        )
    ).first():
        raise RuntimeError("Cannot downgrade while date-only or recurring Google events exist.")
    with op.batch_alter_table("google_timed_event") as batch:
        batch.drop_constraint("ck_google_event_interval", type_="check")
        batch.drop_column("original_start_date")
        batch.drop_column("original_start_time")
        batch.drop_column("recurring_event_id")
        batch.drop_column("end_date")
        batch.drop_column("start_date")
        batch.alter_column("end_time", existing_type=sa.DateTime(), nullable=False)
        batch.alter_column("start_time", existing_type=sa.DateTime(), nullable=False)
