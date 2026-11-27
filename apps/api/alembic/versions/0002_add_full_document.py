"""Add full_document JSONB column to paper_cards.

Revision ID: 0002_add_full_document
Revises: 0001_initial_schema
Create Date: 2026-11-27 17:25:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002_add_full_document"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "paper_cards",
        sa.Column("full_document", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("paper_cards", "full_document")
