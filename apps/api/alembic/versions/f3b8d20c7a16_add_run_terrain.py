"""Add the ground under trail runs, for showing them in 3D."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f3b8d20c7a16"
down_revision: Union[str, Sequence[str], None] = "e7a1c93d5f04"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "run_terrain",
        sa.Column("activity_id", sa.Uuid(), sa.ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("run_terrain")
