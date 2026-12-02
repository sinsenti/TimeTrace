"""Join the independently qualified date-only, review and habit schema additions."""

revision = "0004_hosted_workspace_merge"
down_revision = ("0003_all_day_143", "0003_hosted_reviews_148", "0003_hosted_habits149")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    raise RuntimeError("Destructive hosted downgrade is unsupported; restore a matching backup instead.")
