"""Add each run's speed histogram for the wrapped intensity slide."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a41d8e2f60c9"
down_revision: Union[str, Sequence[str], None] = "f3a92c60d7b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "run_speeds",
        sa.Column("activity_id", sa.Uuid(), sa.ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("bins", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("run_speeds")
