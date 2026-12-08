"""Admission gate holding area: papers deferred until their significance is known.

Revision ID: 0004_pending_papers
Revises: 0003_paper_sources
Create Date: 2026-12-08 10:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004_pending_papers"
down_revision: Union[str, None] = "0003_paper_sources"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "pending_papers",
        sa.Column("arxiv_id", sa.Text(), primary_key=True),
        sa.Column("record", postgresql.JSONB(), nullable=False),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("checks", sa.Integer(), nullable=False, server_default=sa.text("1")),
    )
    op.create_index("ix_pending_papers_first_seen_at", "pending_papers", ["first_seen_at"])


def downgrade() -> None:
    op.drop_index("ix_pending_papers_first_seen_at", table_name="pending_papers")
    op.drop_table("pending_papers")
