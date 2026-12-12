import uuid
from datetime import date, datetime

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TSVECTOR, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    email: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    display_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    global_taste_vector: Mapped[list[float] | None] = mapped_column(
        Vector(768), nullable=True
    )
    preferences: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        server_default=text(
            '\'{"theme": "dark", "layer_default": "problem", "audio_autoplay": false, "recency_mode": "balanced"}\'::jsonb'
        ),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    feed_queries: Mapped[list["FeedQuery"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    interactions: Mapped[list["UserInteraction"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    collections: Mapped[list["Collection"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    sync_states: Mapped[list["SyncState"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class FeedQuery(Base):
    __tablename__ = "feed_queries"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(Text, nullable=False)
    query_text: Mapped[str] = mapped_column(Text, nullable=False)
    filters: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    query_embedding: Mapped[list[float]] = mapped_column(Vector(768), nullable=False)
    # Embedded with the hash fallback: re-embedded on the next read (migration 0008).
    embedding_is_fallback: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    taste_vector: Mapped[list[float] | None] = mapped_column(Vector(768), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("true")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    user: Mapped["User"] = relationship(back_populates="feed_queries")


class Paper(Base):
    __tablename__ = "papers"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    arxiv_id: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    doi: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    openalex_id: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    s2_paper_id: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    abstract: Mapped[str] = mapped_column(Text, nullable=False)
    authors: Mapped[list[dict]] = mapped_column(JSONB, nullable=False)
    categories: Mapped[list[str]] = mapped_column(
        ARRAY(Text), nullable=False, server_default=text("'{}'")
    )
    concepts: Mapped[list[dict]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    venue: Mapped[str | None] = mapped_column(Text, nullable=True)
    published_at: Mapped[date] = mapped_column(Date, nullable=False)
    oa_pdf_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    ar5iv_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    citation_count: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("0")
    )
    influential_citation_count: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("0")
    )
    sources: Mapped[list[str]] = mapped_column(
        ARRAY(Text), nullable=False, server_default=text("'{}'")
    )
    community_upvotes: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("0")
    )
    code_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Words in the parsed full text (set when an LLM card is built); drives read_time_minutes.
    word_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768), nullable=True)
    search_tsv: Mapped[str | None] = mapped_column(
        TSVECTOR,
        Computed(
            "setweight(to_tsvector('english', coalesce(title, '')), 'A') || "
            "setweight(to_tsvector('english', coalesce(abstract, '')), 'B')",
            persisted=True,
        ),
    )
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    card: Mapped["PaperCard | None"] = relationship(
        back_populates="paper", uselist=False, cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index(
            "idx_papers_embedding",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
        Index("idx_papers_tsv", "search_tsv", postgresql_using="gin"),
        Index("idx_papers_pub", published_at.desc()),
    )


class PaperCard(Base):
    __tablename__ = "paper_cards"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    paper_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("papers.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    hook: Mapped[dict] = mapped_column(JSONB, nullable=False)
    problem: Mapped[dict] = mapped_column(JSONB, nullable=False)
    method: Mapped[dict] = mapped_column(JSONB, nullable=False)
    results: Mapped[dict] = mapped_column(JSONB, nullable=False)
    limitations: Mapped[dict] = mapped_column(JSONB, nullable=False)
    key_figure_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    key_figure_caption: Mapped[str | None] = mapped_column(Text, nullable=True)
    audio_script: Mapped[str] = mapped_column(Text, nullable=False)
    audio_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    verification_status: Mapped[str] = mapped_column(Text, nullable=False)
    model_version: Mapped[str] = mapped_column(Text, nullable=False)
    full_document: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    # Last LLM-upgrade attempt that stored nothing (no full text yet, or the LLM failed): such a
    # card waits a day instead of taking an upgrade slot every run (migration 0008).
    llm_attempted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    generated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    paper: Mapped["Paper"] = relationship(back_populates="card")

    __table_args__ = (
        CheckConstraint(
            "verification_status IN ('verified', 'repaired', 'abstract_only_fallback', 'summary')",
            name="ck_paper_cards_verification_status",
        ),
    )


class UserInteraction(Base):
    __tablename__ = "user_interactions"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True
    )  # Client UUIDv7 for offline idempotency
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    paper_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("papers.id", ondelete="CASCADE"),
        nullable=False,
    )
    feed_query_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("feed_queries.id", ondelete="SET NULL"),
        nullable=True,
    )
    interaction_type: Mapped[str] = mapped_column(Text, nullable=False)
    dwell_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Short context for reader events, e.g. the section of a section_view (migration 0008).
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    client_ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    server_ts: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    user: Mapped["User"] = relationship(back_populates="interactions")

    __table_args__ = (
        CheckConstraint(
            "interaction_type IN ('like', 'unlike', 'bookmark', 'unbookmark', "
            "'save', 'unsave', 'expand', 'dwell', 'skip', 'open_pdf', 'open_original', "
            "'open_full_text', 'section_view', 'audio_play', 'audio_complete', 'feed_end')",
            name="ck_user_interactions_type",
        ),
        CheckConstraint("char_length(detail) <= 64", name="ck_user_interactions_detail_len"),
        Index(
            "idx_interactions_user_paper",
            "user_id",
            "paper_id",
            client_ts.desc(),
        ),
    )


class Collection(Base):
    __tablename__ = "collections"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_deleted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    user: Mapped["User"] = relationship(back_populates="collections")
    items: Mapped[list["CollectionItem"]] = relationship(
        back_populates="collection", cascade="all, delete-orphan"
    )


class CollectionItem(Base):
    __tablename__ = "collection_items"

    collection_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("collections.id", ondelete="CASCADE"),
        primary_key=True,
    )
    paper_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("papers.id", ondelete="CASCADE"),
        primary_key=True,
    )
    note_markdown: Mapped[str | None] = mapped_column(Text, nullable=True)
    tags: Mapped[list[str]] = mapped_column(
        ARRAY(Text), nullable=False, server_default=text("'{}'")
    )
    added_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    is_deleted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    collection: Mapped["Collection"] = relationship(back_populates="items")


class SyncState(Base):
    __tablename__ = "sync_states"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    device_id: Mapped[str] = mapped_column(Text, primary_key=True)
    last_sync_ts: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    last_feed_cursor: Mapped[str | None] = mapped_column(Text, nullable=True)
    platform: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    user: Mapped["User"] = relationship(back_populates="sync_states")

    __table_args__ = (
        CheckConstraint(
            "platform IN ('ios', 'android', 'web')",
            name="ck_sync_states_platform",
        ),
    )


class PendingPaper(Base):
    """Papers the admission gate deferred until OpenAlex can tell how significant they are."""

    __tablename__ = "pending_papers"

    arxiv_id: Mapped[str] = mapped_column(Text, primary_key=True)
    record: Mapped[dict] = mapped_column(JSONB, nullable=False)
    first_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    last_checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    checks: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
