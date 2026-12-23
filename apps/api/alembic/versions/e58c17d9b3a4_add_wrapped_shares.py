"""Add public share links for a year's wrapped."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e58c17d9b3a4"
down_revision: Union[str, Sequence[str], None] = "d27b60e5fa18"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "wrapped_shares",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("athlete_id", sa.Uuid(), sa.ForeignKey("athletes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("token", sa.String(length=64), nullable=False, unique=True),
        sa.Column("include_maps", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("athlete_id", "year", name="uq_wrapped_shares_athlete_year"),
    )


def downgrade() -> None:
    op.drop_table("wrapped_shares")
