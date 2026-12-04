"""Explicit CLI release step for hosted PostgreSQL. Never run from an app startup."""

import argparse
import os
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from sqlalchemy import text
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError

from timetrace.db.hosted import (
    HOSTED_REVISION,
    HOSTED_VERSION_TABLE,
    hosted_engine,
    neon_preview_direct_url,
    postgres_url,
    schema_tables,
)


def migrate_hosted(url: str | URL | None = None) -> None:
    target = postgres_url("TIMETRACE_HOSTED_MIGRATION_URL", url)
    engine = hosted_engine(target)
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).with_name("hosted_migrations")))
    try:
        with engine.begin() as conn:
            # Hold the lock over verification, version writes and all transactional DDL.
            conn.execute(text("SELECT pg_advisory_xact_lock(607431449218813721)"))
            tables = schema_tables(conn)
            if tables:
                if HOSTED_VERSION_TABLE not in tables or not conn.scalar(
                    text(f"SELECT version_num FROM {HOSTED_VERSION_TABLE}")
                ):
                    raise RuntimeError("Refusing to migrate a nonempty unversioned PostgreSQL schema.")
            config.attributes["connection"] = conn
            config.attributes["fresh_install"] = not tables
            command.upgrade(config, HOSTED_REVISION)
    except SQLAlchemyError, CommandError:
        raise RuntimeError("Hosted PostgreSQL migration failed; check the target, privileges and revision.") from None
    finally:
        engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--neon-preview-endpoint", help="Manually verify and supply the dedicated direct Neon hostname")
    parser.add_argument("--full-preview", action="store_true", help="Require the separate full Preview database")
    args = parser.parse_args()
    if args.full_preview and not args.neon_preview_endpoint:
        parser.error("--full-preview requires --neon-preview-endpoint.")
    try:
        url = (
            neon_preview_direct_url(
                os.getenv("TIMETRACE_HOSTED_MIGRATION_URL", ""),
                args.neon_preview_endpoint,
                full_preview=args.full_preview,
            )
            if args.neon_preview_endpoint
            else None
        )
        migrate_hosted(url)
    except (RuntimeError, ImportError) as exc:
        print(str(exc) if isinstance(exc, RuntimeError) else "Install the hosted extra first.", file=sys.stderr)
        return 1
    print(f"Hosted schema ready: {HOSTED_REVISION}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
