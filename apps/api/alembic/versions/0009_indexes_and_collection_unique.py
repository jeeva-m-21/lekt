"""Add hot-query indexes and unique active collection name index per user.

Revision ID: 0009_indexes_collection_unique
Revises: 0008_reader_events_embed_flag
Create Date: 2026-12-26
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0009_indexes_collection_unique"
down_revision = "0008_reader_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_papers_sources_gin",
        "papers",
        ["sources"],
        unique=False,
        postgresql_using="gin",
    )
    op.create_index(
        "ix_papers_community_upvotes_desc",
        "papers",
        [sa.text("community_upvotes DESC")],
        unique=False,
    )
    op.create_index(
        "ix_papers_citation_count_desc",
        "papers",
        [sa.text("citation_count DESC")],
        unique=False,
    )
    op.create_index(
        "ix_user_interactions_user_server_ts",
        "user_interactions",
        ["user_id", "server_ts"],
        unique=False,
    )
    op.create_index(
        "ix_feed_queries_user_active",
        "feed_queries",
        ["user_id", "is_active"],
        unique=False,
    )
    op.create_index(
        "ix_collections_user_deleted",
        "collections",
        ["user_id", "is_deleted"],
        unique=False,
    )
    op.execute(
        sa.text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_collections_user_active_norm_name "
            "ON collections (user_id, lower(btrim(name))) "
            "WHERE is_deleted = false"
        )
    )


def downgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS uq_collections_user_active_norm_name"))
    op.drop_index("ix_collections_user_deleted", table_name="collections")
    op.drop_index("ix_feed_queries_user_active", table_name="feed_queries")
    op.drop_index("ix_user_interactions_user_server_ts", table_name="user_interactions")
    op.drop_index("ix_papers_citation_count_desc", table_name="papers")
    op.drop_index("ix_papers_community_upvotes_desc", table_name="papers")
    op.drop_index("ix_papers_sources_gin", table_name="papers")
