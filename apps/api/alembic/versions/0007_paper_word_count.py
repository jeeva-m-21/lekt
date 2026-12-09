"""papers.word_count: real read time instead of the 12-minute placeholder.

Counted from the parsed full text (paragraph blocks in paper_cards.full_document) when an LLM card
is built. NULL means the full text was never parsed, and the clients hide the read time.

Revision ID: 0007_paper_word_count
Revises: 0006_fix_published_dates
Create Date: 2026-12-09 22:35:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0007_paper_word_count"
down_revision: Union[str, None] = "0006_fix_published_dates"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_BACKFILL = r"""
UPDATE papers p SET word_count = w.words
FROM (
  SELECT c.paper_id,
         sum(coalesce(array_length(regexp_split_to_array(trim(t #>> '{}'), '\s+'), 1), 0))::int AS words
  FROM paper_cards c,
       jsonb_path_query(c.full_document, '$.sections[*].original_blocks[*] ? (@.type == "paragraph").text') AS t
  WHERE c.full_document IS NOT NULL
  GROUP BY c.paper_id
) w
WHERE p.id = w.paper_id AND w.words > 0
"""


def upgrade() -> None:
    op.add_column("papers", sa.Column("word_count", sa.Integer(), nullable=True))
    op.execute(_BACKFILL)


def downgrade() -> None:
    op.drop_column("papers", "word_count")
