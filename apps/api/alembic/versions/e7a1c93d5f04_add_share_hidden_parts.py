"""Let links leave out any part of a year, not only the maps."""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e7a1c93d5f04"
down_revision: Union[str, Sequence[str], None] = "c2f7d41b9e58"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("wrapped_shares", sa.Column("hidden", sa.JSON(), nullable=False, server_default="[]"))
    op.execute("""UPDATE wrapped_shares SET hidden = '["maps", "replays"]' WHERE NOT include_maps""")


def downgrade() -> None:
    op.drop_column("wrapped_shares", "hidden")
