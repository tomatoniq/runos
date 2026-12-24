"""Add the temperature at the start of each run."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a81f4c6e2d97"
down_revision: Union[str, Sequence[str], None] = "d5e90b7a3c16"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("run_weather", sa.Column("start_temp_c", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("run_weather", "start_temp_c")
