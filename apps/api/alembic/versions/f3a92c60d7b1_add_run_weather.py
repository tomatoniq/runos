"""Add weather during each run for the wrapped."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f3a92c60d7b1"
down_revision: Union[str, Sequence[str], None] = "e58c17d9b3a4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "run_weather",
        sa.Column("activity_id", sa.Uuid(), sa.ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True),
        *(
            sa.Column(name, sa.Float(), nullable=False)
            for name in ("temp_c", "feels_c", "rain_mm", "snow_cm", "snow_depth_cm", "cloud_pct", "wind_kmh")
        ),
        sa.Column("daylight", sa.Boolean(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("run_weather")
