"""Reader events that measure PDF exits, and a flag for hash-fallback stream embeddings.

- user_interactions: new types open_pdf, open_original, open_full_text, section_view, audio_play,
  audio_complete, feed_end, plus an optional short ``detail`` (e.g. the section name).
  Without them nobody could see how often a card sends the reader to the PDF.
- feed_queries.embedding_is_fallback: the stream was embedded with the hash fallback (Fireworks
  down or unconfigured). Cosine against real qwen3 vectors means nothing, so such a stream is
  re-embedded the next time it is read.
- paper_cards.llm_attempted_at: when an LLM upgrade last stored nothing. Upgrades used to take the
  newest basic cards, i.e. the 2 just created, so older abstract-only cards were never upgraded
  (16 of 18 papers from 2-4 Dec) and a paper without full text kept its slot every run.

Revision ID: 0008_reader_events
Revises: 0007_paper_word_count
Create Date: 2026-12-12 21:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0008_reader_events"
down_revision: Union[str, None] = "0007_paper_word_count"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_OLD_TYPES = ("like", "unlike", "bookmark", "unbookmark", "save", "unsave", "expand", "dwell", "skip")
_NEW_TYPES = _OLD_TYPES + (
    "open_pdf",
    "open_original",
    "open_full_text",
    "section_view",
    "audio_play",
    "audio_complete",
    "feed_end",
)


def _check(types: tuple[str, ...]) -> str:
    return "interaction_type IN (" + ", ".join(f"'{t}'" for t in types) + ")"


def upgrade() -> None:
    op.add_column("paper_cards", sa.Column("llm_attempted_at", sa.DateTime(timezone=True), nullable=True))
    op.drop_constraint("ck_user_interactions_type", "user_interactions", type_="check")
    op.create_check_constraint("ck_user_interactions_type", "user_interactions", _check(_NEW_TYPES))
    op.add_column("user_interactions", sa.Column("detail", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_user_interactions_detail_len", "user_interactions", "char_length(detail) <= 64"
    )
    op.add_column(
        "feed_queries",
        sa.Column(
            "embedding_is_fallback", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )


def downgrade() -> None:
    op.drop_column("paper_cards", "llm_attempted_at")
    op.drop_column("feed_queries", "embedding_is_fallback")
    op.drop_constraint("ck_user_interactions_detail_len", "user_interactions", type_="check")
    op.drop_column("user_interactions", "detail")
    new_only = ", ".join(f"'{t}'" for t in _NEW_TYPES if t not in _OLD_TYPES)
    op.execute(f"DELETE FROM user_interactions WHERE interaction_type IN ({new_only})")
    op.drop_constraint("ck_user_interactions_type", "user_interactions", type_="check")
    op.create_check_constraint("ck_user_interactions_type", "user_interactions", _check(_OLD_TYPES))
