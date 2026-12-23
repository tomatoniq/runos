"""Add each run's power histogram and hand-set power thresholds."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b7c3f1a94e20"
down_revision: Union[str, Sequence[str], None] = "a41d8e2f60c9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "run_powers",
        sa.Column("activity_id", sa.Uuid(), sa.ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("bins", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "power_thresholds",
        sa.Column("athlete_id", sa.Uuid(), sa.ForeignKey("athletes.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("starts_on", sa.Date(), primary_key=True),
        sa.Column("watts", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("power_thresholds")
    op.drop_table("run_powers")
