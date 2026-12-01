"""Hosted Alembic environment. Only the explicit release command supplies a connection."""

from alembic import context

connection = context.config.attributes["connection"]
context.configure(connection=connection, version_table="timetrace_hosted_version")
with context.begin_transaction():
    context.run_migrations()
