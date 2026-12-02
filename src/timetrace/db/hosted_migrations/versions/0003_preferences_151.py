"""Persist the supported hosted workspace Preferences (#151), after the integrated workspace merge."""

from alembic import op

revision = "0003_preferences_151"
down_revision = "0004_hosted_workspace_merge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE workspace_preferences (
        singleton boolean PRIMARY KEY CHECK (singleton = true),
        revision integer NOT NULL CHECK (revision > 0), preferences jsonb NOT NULL
    )""")
    # Frozen defaults: never infer a reporting timezone from the deployment host or browser.
    op.execute("""INSERT INTO workspace_preferences VALUES (true, 1, '{
        "appearance": "light", "lightTheme": "refined", "theme": "midnight",
        "defaultView": "auto", "firstDayOfWeek": 1, "slotDuration": "auto",
        "calendarDensity": 88, "autoScrollNow": true, "reportingTimezone": "UTC"
    }'::jsonb)""")


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
