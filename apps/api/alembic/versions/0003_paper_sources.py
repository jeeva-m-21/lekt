"""Track ingest sources, community upvotes and code links on papers.

Revision ID: 0003_paper_sources
Revises: 0002_add_full_document
Create Date: 2026-12-07 08:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003_paper_sources"
down_revision: Union[str, None] = "0002_add_full_document"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "papers",
        sa.Column(
            "sources",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
    )
    op.add_column(
        "papers",
        sa.Column(
            "community_upvotes",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column("papers", sa.Column("code_url", sa.Text(), nullable=True))
    op.execute("UPDATE papers SET sources = ARRAY['arxiv'] WHERE arxiv_id IS NOT NULL")


def downgrade() -> None:
    op.drop_column("papers", "code_url")
    op.drop_column("papers", "community_upvotes")
    op.drop_column("papers", "sources")
