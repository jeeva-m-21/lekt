"""Fix impossible publication dates: never later than the arXiv ID's month.

arXiv's OAI feed reported some re-ingested old papers as newly created (1906.07774 came back as
created 2026-11-20), so 2019 papers showed as "2026" and ranked as brand new. An arXiv ID encodes
the year and month of the first submission; a first-version date more than one month after that
is impossible, so those rows are reset to the first day of the ID's month. Matches
`arxiv_harvester.plausible_published_at`, which now guards every new harvest.

Revision ID: 0006_fix_published_dates
Revises: 0005_summary_status
Create Date: 2026-12-09 22:30:00.000000
"""

from typing import Sequence, Union

from alembic import op

revision: str = "0006_fix_published_dates"
down_revision: Union[str, None] = "0005_summary_status"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_FIX = r"""
WITH ids AS (
  SELECT id, published_at,
    CASE
      WHEN arxiv_id ~ '^\d{4}\.\d{4,5}' THEN substr(arxiv_id, 1, 4)
      WHEN arxiv_id ~ '^[a-z\-]+(\.[A-Z]{2})?/\d{7}' THEN substring(arxiv_id from '/(\d{4})')
    END AS yymm
  FROM papers
), months AS (
  SELECT id, published_at,
    make_date(CASE WHEN substr(yymm, 1, 2)::int < 91 THEN 2000 ELSE 1900 END + substr(yymm, 1, 2)::int,
              substr(yymm, 3, 2)::int, 1) AS id_month
  FROM ids
  WHERE yymm IS NOT NULL AND substr(yymm, 3, 2)::int BETWEEN 1 AND 12
)
UPDATE papers p SET published_at = m.id_month
FROM months m
WHERE p.id = m.id AND m.published_at >= m.id_month + interval '2 months'
"""


def upgrade() -> None:
    op.execute(_FIX)


def downgrade() -> None:
    # Data correction only; the wrong dates are not worth restoring.
    pass
