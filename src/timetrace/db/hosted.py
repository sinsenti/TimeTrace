"""PostgreSQL connection and schema contract for the hosted timer slice."""

import os
import re
from collections.abc import Callable
from time import perf_counter_ns

from certifi import where
from sqlalchemy import inspect, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.pool import NullPool
from sqlmodel import Session, create_engine

from timetrace.core.exceptions import ConflictError
from timetrace.db.postgres_timer_store import PostgresTimerStore

FULL_PREVIEW_DATABASE = "timetrace_full_preview"
FULL_PREVIEW_ROLE = "timetrace_full_runtime"

HOSTED_REVISION = "0008_dashboard_starters"
HOSTED_VERSION_TABLE = "timetrace_hosted_version"
HOSTED_TABLES = frozenset(
    {
        "workspace_preferences",
        "dashboard",
        "dashboardwidget",
        "dashboard_starter_state",
        "goal_definition",
        "goal_settings_version",
        "goal_settings_receipt",
        "goal_reporting_context",
        "habit",
        "habitlog",
        "habitgoalhistory",
        "taskstatus",
        "task",
        "scheduled_session",
        "session",
        "mutation_operation",
        "work_correction",
        "timer_notification",
        "hosted_timer_state",
        "recurrenceexception",
        "taskreview",
        "dayreview",
        "ratingdefinition",
        "ratingentry",
        "local_all_day_event",
        HOSTED_VERSION_TABLE,
    }
)


def postgres_url(env: str, supplied: str | URL | None = None) -> URL:
    raw = supplied if supplied is not None else os.getenv(env)
    if not raw:
        raise RuntimeError(f"Set {env} to an explicit PostgreSQL connection URL.")
    try:
        url = make_url(raw)
    except ArgumentError, ValueError:
        raise RuntimeError(f"Invalid PostgreSQL connection URL in {env}.") from None
    if url.drivername not in {"postgres", "postgresql", "postgresql+psycopg"} or not url.host or not url.database:
        raise RuntimeError(f"Set {env} to an explicit PostgreSQL connection URL.")
    return url.set(drivername="postgresql+psycopg")


def with_verified_tls(url: URL) -> URL:
    # The binary psycopg wheel can look at a different trust path than the host OpenSSL.
    return url.update_query_dict({"sslmode": "verify-full", "sslrootcert": where()})


def neon_preview_direct_url(raw_url: str | None, endpoint: str, *, full_preview: bool = False) -> URL:
    """Require explicit identity of a dedicated Neon preview before touching it."""
    url = postgres_url("TIMETRACE_HOSTED_MIGRATION_URL", raw_url)
    if (
        not re.fullmatch(r"ep-(?![a-z0-9-]*-pooler\.)[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech", endpoint)
        or url.host != endpoint
        or url.database != (FULL_PREVIEW_DATABASE if full_preview else "timetrace_preview")
        or not url.username
        or url.username in {FULL_PREVIEW_ROLE, "timetrace_runtime"}
        or not url.password
        or url.port not in {None, 5432}
        or url.query.keys() - {"sslmode", "sslrootcert", "channel_binding"}
        or url.query.get("sslmode") not in {"require", "verify-full"}
    ):
        raise RuntimeError("Select the matching direct endpoint of the dedicated Neon preview database.")
    return with_verified_tls(url)


def hosted_engine(url: URL):
    return create_engine(
        url,
        poolclass=NullPool,
        hide_parameters=True,
        connect_args={"connect_timeout": 5, "prepare_threshold": None},
    )


def schema_tables(connection) -> set[str]:
    schema = connection.scalar(text("SELECT current_schema()"))
    if schema is None:
        raise RuntimeError("The hosted PostgreSQL target has no active schema.")
    return set(inspect(connection).get_table_names(schema=schema))


def require_hosted_schema(
    engine,
    *,
    require_starters: bool = False,
    require_workspace_state: bool = False,
    on_connect: Callable[[int], None] | None = None,
) -> None:
    started = perf_counter_ns() if on_connect is not None else 0
    try:
        with engine.connect() as conn:
            if on_connect is not None:
                on_connect(perf_counter_ns() - started)
            if HOSTED_TABLES <= schema_tables(conn):
                revisions = conn.execute(text(f"SELECT version_num FROM {HOSTED_VERSION_TABLE}")).scalars().all()
                if revisions == [HOSTED_REVISION]:
                    with Session(conn) as session:
                        PostgresTimerStore(session).read()
                    # The installation decision survives even when every dashboard is deleted.
                    if require_starters or require_workspace_state:
                        installed = conn.scalar(text("SELECT installed FROM dashboard_starter_state WHERE id = 1"))
                        if require_starters and installed is not True:
                            raise RuntimeError("Run the synthetic full Preview seeder before enabling the workspace.")
                        if require_workspace_state and installed is None:
                            raise RuntimeError("Verify the imported workspace before enabling the Production app.")
                    return
    except SQLAlchemyError, ConflictError:
        pass
    # Do not expose connection details or infer a usable schema from partial state.
    raise RuntimeError("Apply the hosted PostgreSQL migrations to the configured database and check connectivity.")
