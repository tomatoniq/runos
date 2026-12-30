"""Connecting to Intervals through its own sign-in, and what somebody chose when they set up."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a2c6e19f4b83"
down_revision: Union[str, Sequence[str], None] = "f3b8d20c7a16"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("intervals_connections", sa.Column("kind", sa.String(10), nullable=False, server_default="key"))
    op.create_table(
        "athlete_settings",
        sa.Column("athlete_id", sa.Uuid(), sa.ForeignKey("athletes.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("intensity_by", sa.String(10), nullable=True),
        sa.Column("threshold_pace_s", sa.Integer(), nullable=True),
        sa.Column("welcomed_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("athlete_settings")
    op.drop_column("intervals_connections", "kind")
