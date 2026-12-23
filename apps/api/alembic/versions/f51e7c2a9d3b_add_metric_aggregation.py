"""Add aggregation semantics to metric definitions."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f51e7c2a9d3b"
down_revision: Union[str, Sequence[str], None] = "e2d4a6117c90"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "metric_definitions",
        sa.Column("aggregation", sa.String(length=30), nullable=True),
    )
    op.execute(
        sa.text(
            "UPDATE metric_definitions SET aggregation = CASE key "
            "WHEN 'activity.distance' THEN 'sum' "
            "WHEN 'activity.elapsed_time' THEN 'sum' "
            "WHEN 'activity.moving_time' THEN 'sum' "
            "WHEN 'activity.elevation_gain' THEN 'sum' "
            "WHEN 'activity.average_speed' THEN 'weighted_mean' "
            "WHEN 'activity.average_pace' THEN 'weighted_mean' "
            "WHEN 'activity.moving_fraction' THEN 'weighted_mean' "
            "END"
        )
    )
    op.alter_column(
        "metric_definitions",
        "aggregation",
        existing_type=sa.String(length=30),
        nullable=False,
    )


def downgrade() -> None:
    op.drop_column("metric_definitions", "aggregation")
