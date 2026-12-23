"""Add stored water outlines for the wrapped city heatmaps."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d27b60e5fa18"
down_revision: Union[str, Sequence[str], None] = "c91f4ad07e36"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "city_water",
        sa.Column("lat", sa.Float(), primary_key=True),
        sa.Column("lng", sa.Float(), primary_key=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("city_water")
