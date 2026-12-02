"""Add the native recurrence, review and rating tables needed by workspace reads."""

from alembic import op
from sqlalchemy import text
from uuid_utils import uuid7

revision = "0002_hosted_workspace_reads"
down_revision = "0001_hosted_timer_slice"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE recurrenceexception (
        id varchar PRIMARY KEY, task_id varchar NOT NULL REFERENCES task(id),
        occurrence_start timestamp NOT NULL, kind varchar NOT NULL, session_id varchar REFERENCES session(id),
        scheduled_session_id varchar UNIQUE REFERENCES scheduled_session(id), created_at timestamp NOT NULL,
        CONSTRAINT uq_recurrence_exception UNIQUE (task_id, occurrence_start),
        CONSTRAINT ck_recurrence_exception_target CHECK (
            (kind = 'skip' AND session_id IS NULL AND scheduled_session_id IS NULL) OR
            (kind = 'override' AND ((session_id IS NULL) <> (scheduled_session_id IS NULL)))
        )
    )""")
    op.create_index("ix_recurrenceexception_occurrence_start", "recurrenceexception", ["occurrence_start"])
    op.create_index("ix_recurrenceexception_session_id", "recurrenceexception", ["session_id"])
    op.execute("""CREATE TABLE taskreview (
        id varchar PRIMARY KEY, task_id varchar NOT NULL UNIQUE REFERENCES task(id), difficulty integer NOT NULL,
        what_went_well varchar, blockers varchar, key_takeaways varchar, created_at timestamp NOT NULL
    )""")
    op.execute("""CREATE TABLE ratingdefinition (
        id varchar PRIMARY KEY, name varchar NOT NULL, target_type varchar NOT NULL, min_score integer NOT NULL,
        max_score integer NOT NULL, is_required boolean NOT NULL, description varchar, created_at timestamp NOT NULL
    )""")
    op.execute("""CREATE TABLE ratingentry (
        id varchar PRIMARY KEY, rating_definition_id varchar NOT NULL REFERENCES ratingdefinition(id),
        target_type varchar NOT NULL, target_id varchar NOT NULL, score integer, dismissed boolean NOT NULL,
        notes varchar, created_at timestamp NOT NULL
    )""")
    op.create_index("ix_ratingentry_target", "ratingentry", ["target_type", "target_id"])
    op.create_index("ix_task_parent_id", "task", ["parent_id"])
    # Prime only an empty board. The hosted GET must not seed rows or require write privileges.
    bind = op.get_bind()
    if not bind.scalar(text("SELECT EXISTS (SELECT 1 FROM taskstatus)")):
        bind.execute(
            text("""INSERT INTO taskstatus
                (id, name, is_completed, is_hide_by_default, is_scheduled_trigger, color, position, created_at)
                VALUES (:id, :name, :done, :done, :schedule, :color, :position, now() AT TIME ZONE 'UTC')"""),
            [
                {
                    "id": str(uuid7()),
                    "name": name,
                    "done": done,
                    "schedule": schedule,
                    "color": color,
                    "position": position,
                }
                for position, (name, done, schedule, color) in enumerate(
                    (
                        ("To Do", False, False, "#2563eb"),
                        ("Ongoing", False, False, "#d97706"),
                        ("Scheduled", False, True, "#7c3aed"),
                        ("Done", True, False, "#059669"),
                        ("Backlog", False, False, "#64748b"),
                    )
                )
            ],
        )


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
