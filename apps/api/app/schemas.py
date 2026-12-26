from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, HttpUrl, field_validator, model_validator


class CitationSpan(BaseModel):
    section: str
    quote: str


class MetricChip(BaseModel):
    dataset: str
    metric: str
    value: str
    baseline: str | None = None


class LayerBullet(BaseModel):
    lead: str
    text: str
    chips: list[str] = Field(default_factory=list)


class CardLayer(BaseModel):
    bullets: list[LayerBullet] = Field(max_length=3)
    citations: list[CitationSpan] = Field(default_factory=list)


class ResultsLayer(CardLayer):
    metrics: list[MetricChip] = Field(default_factory=list)


class Hook(BaseModel):
    text: str
    highlight_metric: str | None = None
    citations: list[CitationSpan] = Field(default_factory=list)


class Author(BaseModel):
    name: str
    affiliation: str | None = None


class PaperMeta(BaseModel):
    id: UUID
    arxiv_id: str | None = None
    doi: str | None = None
    title: str
    authors: list[Author]
    categories: list[str]
    venue: str | None = None
    published_at: str
    read_time_minutes: int | None = Field(default=None, gt=0)  # None: full text never parsed
    citation_count: int = Field(default=0, ge=0)
    influential_citation_count: int = Field(default=0, ge=0)
    oa_pdf_url: HttpUrl | None = None
    ar5iv_url: HttpUrl | None = None
    upvotes: int = Field(default=0, ge=0)
    code_url: HttpUrl | None = None
    sources: list[str] = Field(default_factory=list)


class PaperCardContent(BaseModel):
    id: UUID
    paper_id: UUID
    impact_badge: str | None = None
    hook: Hook
    problem: CardLayer
    method: CardLayer
    results: ResultsLayer
    limitations: CardLayer
    key_figure_url: str | None = None
    key_figure_caption: str | None = None
    audio_script: str
    audio_url: str | None = None
    # Estimated from audio_script when not given (never the old 58 s placeholder).
    audio_duration_sec: int = Field(default=0, ge=0)
    verification_status: Literal["verified", "repaired", "abstract_only_fallback", "summary"]
    full_document: dict | None = None

    @model_validator(mode="after")
    def _estimate_audio_length(self) -> "PaperCardContent":
        if self.audio_duration_sec <= 0:
            from app.services.reading_time import audio_seconds

            self.audio_duration_sec = audio_seconds(self.audio_script)
        return self


class UserPaperState(BaseModel):
    liked: bool = False
    bookmarked: bool = False
    collection_ids: list[UUID] = Field(default_factory=list)


class RankingMeta(BaseModel):
    score: float
    reason: str
    is_exploration: bool = False


class FeedItem(BaseModel):
    paper: PaperMeta
    card: PaperCardContent
    user_state: UserPaperState
    ranking_meta: RankingMeta


PaperSource = Literal["arxiv", "huggingface", "hackernews"]
StreamSort = Literal["relevance", "newest", "trending", "cited"]


class FeedResponse(BaseModel):
    items: list[FeedItem]
    next_cursor: str | None = None


class StreamFeedResponse(FeedResponse):
    total: int = Field(ge=0)


InteractionType = Literal[
    "like",
    "unlike",
    "bookmark",
    "unbookmark",
    "save",
    "unsave",
    "expand",
    "dwell",
    "skip",
    # Reader events (no taste weight): how often a card sends the reader elsewhere.
    "open_pdf",
    "open_original",
    "open_full_text",
    "section_view",
    "audio_play",
    "audio_complete",
    "feed_end",
]


class InteractionEvent(BaseModel):
    id: UUID
    paper_id: UUID
    feed_query_id: UUID | None = None
    interaction_type: InteractionType
    dwell_ms: int | None = Field(default=None, ge=0, le=2_147_483_647)
    detail: str | None = Field(default=None, max_length=64)
    client_ts: datetime


class InteractionBatchRequest(BaseModel):
    device_id: str = Field(min_length=1, max_length=128)
    # Bounded so one request can't insert an unlimited number of rows; clients send in chunks.
    events: list[InteractionEvent] = Field(min_length=1, max_length=1000)


class InteractionBatchResponse(BaseModel):
    accepted: int
    duplicates: int
    total: int


class FeedQueryFilters(BaseModel):
    categories: list[str] = Field(default_factory=list)
    min_year: int | None = None
    oa_only: bool = True


class FeedQueryCreate(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    query_text: str = Field(min_length=2, max_length=500)
    filters: FeedQueryFilters = Field(default_factory=FeedQueryFilters)


class FeedQueryUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=80)
    query_text: str | None = Field(default=None, min_length=2, max_length=500)
    filters: FeedQueryFilters | None = None


class FeedQueryOut(BaseModel):
    id: UUID
    title: str
    query_text: str
    filters: FeedQueryFilters = Field(default_factory=FeedQueryFilters)
    is_active: bool = True
    created_at: datetime
    updated_at: datetime


class CollectionCreate(BaseModel):
    id: UUID | None = None
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)

    @field_validator("name")
    @classmethod
    def _strip_and_require_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Collection name cannot be empty")
        return stripped


class CollectionItemUpsert(BaseModel):
    paper_id: UUID
    note_markdown: str | None = Field(default=None, max_length=20_000)
    tags: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=50)


class CollectionItemOut(BaseModel):
    collection_id: UUID
    paper_id: UUID
    note_markdown: str | None = None
    tags: list[str] = Field(default_factory=list)
    added_at: datetime
    updated_at: datetime


class CollectionOut(BaseModel):
    id: UUID
    name: str
    description: str | None = None
    updated_at: datetime
    items: list[CollectionItemOut] = Field(default_factory=list)


class CollectionsListResponse(BaseModel):
    collections: list[CollectionOut]
    paper_collections: dict[UUID, list[UUID]] = Field(default_factory=dict)


class SyncCollectionOut(BaseModel):
    id: UUID
    name: str
    description: str | None = None
    is_deleted: bool = False
    updated_at: datetime


class SyncCollectionItemOut(BaseModel):
    collection_id: UUID
    paper_id: UUID
    note_markdown: str | None = None
    tags: list[str] = Field(default_factory=list)
    added_at: datetime
    is_deleted: bool = False
    updated_at: datetime


class SyncPaperStateOut(BaseModel):
    paper_id: UUID
    liked: bool = False
    bookmarked: bool = False  # in the reading Queue (bookmark/unbookmark)
    saved: bool = False  # saved to a collection (save/unsave); no longer folded into bookmarked
    updated_at: datetime


class SyncDeltaResponse(BaseModel):
    server_ts: datetime
    collections: list[SyncCollectionOut] = Field(default_factory=list)
    collection_items: list[SyncCollectionItemOut] = Field(default_factory=list)
    feed_queries: list[FeedQueryOut] = Field(default_factory=list)
    paper_states: list[SyncPaperStateOut] = Field(default_factory=list)
