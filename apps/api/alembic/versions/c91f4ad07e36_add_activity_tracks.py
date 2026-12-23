"""Add simplified route lines for the wrapped city heatmaps."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c91f4ad07e36"
down_revision: Union[str, Sequence[str], None] = "b3e8f0c2d915"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("activity_locations", sa.Column("track", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("activity_locations", "track")
