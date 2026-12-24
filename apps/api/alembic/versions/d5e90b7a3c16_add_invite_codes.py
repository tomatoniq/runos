"""Add single-use invite codes for creating accounts."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d5e90b7a3c16"
down_revision: Union[str, Sequence[str], None] = "b7c3f1a94e20"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "invite_codes",
        sa.Column("code_hash", sa.String(64), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("used_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("invite_codes")
