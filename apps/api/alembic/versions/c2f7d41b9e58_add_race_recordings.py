"""Add the recordings of each year's best race."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c2f7d41b9e58"
down_revision: Union[str, Sequence[str], None] = "a81f4c6e2d97"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "race_recordings",
        sa.Column("activity_id", sa.Uuid(), sa.ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("race_recordings")
