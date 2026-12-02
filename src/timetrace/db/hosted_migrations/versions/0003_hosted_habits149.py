"""Add habits and enforce one log/target per exact local calendar day (#149)."""

from alembic import op

revision = "0003_hosted_habits149"
down_revision = "0002_hosted_workspace_reads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE habit (
        id varchar PRIMARY KEY, name varchar NOT NULL, habit_type varchar NOT NULL,
        target_value double precision NOT NULL, unit varchar NOT NULL, frequency varchar NOT NULL,
        reminder_time varchar, color varchar NOT NULL, created_at timestamp NOT NULL
    )""")
    op.execute("""CREATE TABLE habitlog (
        id varchar PRIMARY KEY, habit_id varchar NOT NULL REFERENCES habit(id), date_str varchar NOT NULL,
        status varchar NOT NULL, value double precision NOT NULL, notes varchar,
        CONSTRAINT uq_habitlog_local_day UNIQUE (habit_id, date_str)
    )""")
    op.create_index("ix_habitlog_date_str", "habitlog", ["date_str"])
    op.execute("""CREATE TABLE habitgoalhistory (
        id varchar PRIMARY KEY, habit_id varchar NOT NULL REFERENCES habit(id), target_value double precision NOT NULL,
        effective_from varchar NOT NULL, created_at timestamp NOT NULL,
        CONSTRAINT uq_habitgoalhistory_local_day UNIQUE (habit_id, effective_from)
    )""")
    op.create_index("ix_habitgoalhistory_habit_id", "habitgoalhistory", ["habit_id"])
    op.create_index("ix_habitgoalhistory_effective_from", "habitgoalhistory", ["effective_from"])


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
