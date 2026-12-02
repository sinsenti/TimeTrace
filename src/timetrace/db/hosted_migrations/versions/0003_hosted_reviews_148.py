"""Add date-owned day reviews without rewriting existing workspace history."""

from alembic import op

revision = "0003_hosted_reviews_148"
down_revision = "0002_hosted_workspace_reads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE dayreview (
        id varchar PRIMARY KEY, date_str varchar NOT NULL UNIQUE, rating integer NOT NULL,
        highlights varchar, friction varchar, notes varchar, review_skipped boolean NOT NULL,
        created_at timestamp NOT NULL
    )""")


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
