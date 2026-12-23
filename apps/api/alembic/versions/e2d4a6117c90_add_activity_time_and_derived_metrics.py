"""Register additional activity metrics."""

from datetime import datetime, timezone
from typing import Sequence, Union
from uuid import uuid4

from alembic import op
import sqlalchemy as sa


revision: str = "e2d4a6117c90"
down_revision: Union[str, Sequence[str], None] = "c4a9e21f67b3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    metric_definitions = sa.table(
        "metric_definitions",
        sa.column("id", sa.Uuid()),
        sa.column("key", sa.String()),
        sa.column("name", sa.String()),
        sa.column("description", sa.Text()),
        sa.column("scope", sa.String()),
        sa.column("unit", sa.String()),
        sa.column("active", sa.Boolean()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    now = datetime.now(timezone.utc)
    definitions = (
        (
            "activity.elapsed_time",
            "Elapsed Time",
            "The recorded elapsed time for the activity.",
            "seconds",
        ),
        (
            "activity.moving_time",
            "Moving Time",
            "The recorded moving time for the activity.",
            "seconds",
        ),
        (
            "activity.average_speed",
            "Average Speed",
            "Activity distance divided by elapsed time.",
            "meters_per_second",
        ),
        (
            "activity.average_pace",
            "Average Pace",
            "Elapsed time divided by activity distance.",
            "seconds_per_meter",
        ),
        (
            "activity.elevation_gain",
            "Elevation Gain",
            "The recorded elevation gain for the activity.",
            "meters",
        ),
        (
            "activity.moving_fraction",
            "Moving Fraction",
            "Moving time divided by elapsed time.",
            "ratio",
        ),
    )
    op.bulk_insert(
        metric_definitions,
        [
            {
                "id": uuid4(),
                "key": key,
                "name": name,
                "description": description,
                "scope": "activity",
                "unit": unit,
                "active": True,
                "created_at": now,
                "updated_at": now,
            }
            for key, name, description, unit in definitions
        ],
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            "DELETE FROM metric_definitions "
            "WHERE key IN ("
            "'activity.elapsed_time', 'activity.moving_time', "
            "'activity.average_speed', 'activity.average_pace', "
            "'activity.elevation_gain', 'activity.moving_fraction'"
            ")"
        )
    )
