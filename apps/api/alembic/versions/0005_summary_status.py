"""Honest card status: 'summary' for extractive (non-LLM) cards.

The deterministic path labelled every card 'verified' (28/82 prod cards were raw PDF text under
that label). 'summary' = built from the abstract/section text without an LLM; 'verified' and
'repaired' stay reserved for LLM cards that passed the grounding gate.

Revision ID: 0005_summary_status
Revises: 0004_pending_papers
Create Date: 2026-12-09 18:00:00.000000
"""

from typing import Sequence, Union

from alembic import op

revision: str = "0005_summary_status"
down_revision: Union[str, None] = "0004_pending_papers"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_NAME = "ck_paper_cards_verification_status"


def upgrade() -> None:
    op.drop_constraint(_NAME, "paper_cards", type_="check")
    op.create_check_constraint(
        _NAME,
        "paper_cards",
        "verification_status IN ('verified', 'repaired', 'abstract_only_fallback', 'summary')",
    )
    op.execute(
        "UPDATE paper_cards SET verification_status = 'summary' "
        "WHERE model_version = 'deterministic-v1' AND full_document IS NULL"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE paper_cards SET verification_status = 'abstract_only_fallback' "
        "WHERE verification_status = 'summary'"
    )
    op.drop_constraint(_NAME, "paper_cards", type_="check")
    op.create_check_constraint(
        _NAME,
        "paper_cards",
        "verification_status IN ('verified', 'repaired', 'abstract_only_fallback')",
    )
