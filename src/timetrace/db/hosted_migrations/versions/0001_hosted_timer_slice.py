"""Initial hosted PostgreSQL schema for direct Start, Stop and elapsed work."""

from alembic import op

revision = "0001_hosted_timer_slice"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Frozen DDL: future ORM model changes must not rewrite this historical revision.
    op.execute("""CREATE TABLE taskstatus (
        id varchar PRIMARY KEY, name varchar NOT NULL, is_completed boolean NOT NULL,
        is_hide_by_default boolean NOT NULL, is_scheduled_trigger boolean NOT NULL,
        color varchar NOT NULL, position integer NOT NULL, created_at timestamp NOT NULL
    )""")
    op.create_index("ix_taskstatus_name", "taskstatus", ["name"], unique=True)
    op.execute("""CREATE TABLE task (
        id varchar PRIMARY KEY, title varchar NOT NULL, description varchar, priority varchar NOT NULL,
        estimated_minutes integer, status varchar NOT NULL, status_id varchar REFERENCES taskstatus(id),
        parent_id varchar REFERENCES task(id), category varchar NOT NULL, color varchar NOT NULL,
        tags varchar NOT NULL, due_date timestamp, assigned_date varchar, attachments varchar,
        is_recurring boolean NOT NULL, recurrence_rule varchar, recurrence_rrule varchar,
        recurrence_dtstart timestamp, recurrence_duration_minutes integer, recurrence_timezone varchar,
        requires_session_review boolean NOT NULL, created_at timestamp NOT NULL
    )""")
    op.execute("""CREATE TABLE scheduled_session (
        id varchar PRIMARY KEY, task_id varchar REFERENCES task(id), original_start timestamp NOT NULL,
        original_end timestamp NOT NULL, start_time timestamp NOT NULL, end_time timestamp NOT NULL,
        tags varchar NOT NULL, notes varchar, title varchar, revision integer NOT NULL,
        CONSTRAINT ck_scheduled_current_interval CHECK (end_time > start_time),
        CONSTRAINT ck_scheduled_original_interval CHECK (original_end > original_start)
    )""")
    op.create_index("ix_scheduled_session_start_time", "scheduled_session", ["start_time"])
    op.create_index("ix_scheduled_session_task_interval", "scheduled_session", ["task_id", "start_time", "end_time"])
    op.execute("""CREATE TABLE session (
        id varchar PRIMARY KEY, task_id varchar REFERENCES task(id), start_time timestamp NOT NULL,
        end_time timestamp, duration_seconds integer, tags varchar NOT NULL, notes varchar,
        review_skipped boolean NOT NULL, timezone varchar NOT NULL, external_sync_id varchar,
        external_provider varchar, extended_properties_json varchar NOT NULL,
        kind varchar NOT NULL DEFAULT 'legacy_uncertain', provenance varchar,
        scheduled_session_id varchar REFERENCES scheduled_session(id), revision integer NOT NULL DEFAULT 1,
        timer_id varchar, timer_operation_id varchar, timer_segment_id varchar,
        CONSTRAINT ck_session_kind CHECK (
            (kind = 'legacy_uncertain' AND provenance IS NULL AND scheduled_session_id IS NULL)
            OR (kind = 'recorded_work' AND provenance IS NOT NULL AND provenance IN ('manual', 'timer')
                AND end_time IS NOT NULL AND end_time > start_time
                AND (scheduled_session_id IS NULL OR task_id IS NOT NULL))
        ),
        CONSTRAINT uq_timer_operation_segment UNIQUE (timer_operation_id, timer_segment_id)
    )""")
    op.create_index("ix_session_kind_interval", "session", ["kind", "start_time", "end_time", "task_id"])
    op.create_index("ix_session_task_interval", "session", ["task_id", "start_time", "end_time"])
    op.create_index("ix_session_scheduled_session_id", "session", ["scheduled_session_id"])
    op.create_index("ix_session_external_sync_id", "session", ["external_sync_id"])
    op.execute("""CREATE TABLE mutation_operation (
        id varchar PRIMARY KEY, payload_hash varchar NOT NULL, before_revision integer NOT NULL,
        after_revision integer NOT NULL, cutoff varchar NOT NULL, after_state_json varchar NOT NULL,
        result_json varchar NOT NULL, file_finalized boolean NOT NULL
    )""")
    op.execute("""CREATE TABLE work_correction (
        id varchar PRIMARY KEY, operation_id varchar NOT NULL, source_identity varchar NOT NULL,
        source_work_id varchar, source_revision integer NOT NULL, before_json varchar NOT NULL,
        results_json varchar NOT NULL, cutoff varchar NOT NULL, action varchar NOT NULL
    )""")
    for key in ("operation_id", "source_identity", "source_work_id"):
        op.create_index(f"ix_work_correction_{key}", "work_correction", [key])
    op.execute("""CREATE TABLE timer_notification (
        id varchar PRIMARY KEY, timer_id varchar NOT NULL, kind varchar NOT NULL,
        generation integer NOT NULL, due_at varchar NOT NULL, status varchar NOT NULL,
        channel varchar, claim_token varchar, claim_operation varchar, acknowledged boolean NOT NULL,
        UNIQUE (timer_id, kind, generation)
    )""")
    op.create_index("ix_timer_notification_timer_id", "timer_notification", ["timer_id"])
    op.execute("""CREATE TABLE hosted_timer_state (
        id integer PRIMARY KEY CHECK (id = 1), state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object')
    )""")
    op.execute("""INSERT INTO hosted_timer_state (id, state) VALUES (1, jsonb_build_object(
        'version', 2, 'revision', 0, 'timers', '{}'::jsonb, 'pending_operation', NULL,
        'idle_detection_enabled', false
    ))""")


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
