"""Add athlete-chosen place names for the wrapped globe."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b3e8f0c2d915"
down_revision: Union[str, Sequence[str], None] = "a7c3d9e1b204"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "place_names",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("athlete_id", sa.Uuid(), sa.ForeignKey("athletes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lng", sa.Float(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_place_names_athlete_id", "place_names", ["athlete_id"])


def downgrade() -> None:
    op.drop_index("ix_place_names_athlete_id", table_name="place_names")
    op.drop_table("place_names")
