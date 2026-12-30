"""Runs brought in from Garmin's own export: their readings, and where somebody's easy running ends."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b9d41c7e6a52"
down_revision: Union[str, Sequence[str], None] = "a2c6e19f4b83"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("athlete_settings", sa.Column("easy_to", sa.Integer(), nullable=True))
    op.create_table(
        "run_readings",
        sa.Column("activity_id", sa.Uuid(), sa.ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("data", sa.LargeBinary(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("run_readings")
    op.drop_column("athlete_settings", "easy_to")
