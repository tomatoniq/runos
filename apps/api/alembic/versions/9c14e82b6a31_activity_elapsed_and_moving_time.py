"""Separate elapsed and moving activity time

Revision ID: 9c14e82b6a31
Revises: 7f3c2a91d4e8
Create Date: 2026-10-01
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "9c14e82b6a31"
down_revision: Union[str, Sequence[str], None] = "7f3c2a91d4e8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "activities",
        "duration_seconds",
        new_column_name="elapsed_time_seconds",
        existing_type=sa.Float(),
        existing_nullable=True,
    )
    op.alter_column(
        "activities",
        "elapsed_time_seconds",
        existing_type=sa.Float(),
        type_=sa.Integer(),
        existing_nullable=True,
    )
    op.add_column(
        "activities",
        sa.Column("moving_time_seconds", sa.Integer(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("activities", "moving_time_seconds")
    op.alter_column(
        "activities",
        "elapsed_time_seconds",
        existing_type=sa.Integer(),
        type_=sa.Float(),
        existing_nullable=True,
    )
    op.alter_column(
        "activities",
        "elapsed_time_seconds",
        new_column_name="duration_seconds",
        existing_type=sa.Float(),
        existing_nullable=True,
    )
