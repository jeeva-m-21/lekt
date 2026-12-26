from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_PARENTS = Path(__file__).resolve().parents
_REPO_ROOT = _PARENTS[3] if len(_PARENTS) > 3 else _PARENTS[-1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "postgresql+asyncpg://lekt:lekt_dev_password@localhost:5432/lekt"
    standalone_dev_mode: bool = False
    # Serve mock data / keep writes in process memory when Postgres fails. Off by default: in
    # production a fallback write looked saved but was lost on the next deploy, and mock cards were
    # served as the real feed. DB errors now answer 503 so clients keep their retry queues.
    # Local demos opt in with DB_FALLBACK_TO_MOCK=true.
    db_fallback_to_mock: bool = False
    jwt_secret: str | None = None
    # Signed-out requests act as the shared anonymous user; a token that IS sent must be valid.
    allow_anonymous: bool = True
    # Google OAuth (authorization-code flow handled by the API, see app/routers/auth.py)
    google_client_id: str | None = None
    google_client_secret: str | None = None
    public_api_url: str = "https://lekt.onrender.com"
    session_ttl_days: int = 30
    auth_redirect_allowlist: list[str] = [
        "https://lekt.jeeva.website/auth/callback",
        "http://localhost:3000/auth/callback",
        "http://localhost:3005/auth/callback",
        "lekt://auth",
    ]
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://lekt.jeeva.website",
    ]
    cors_origin_regex: str | None = r"^https://(lekt(-[a-z0-9-]+)?\.vercel\.app|lekt\.jeeva\.website)$"
    mock_cards_path: Path = (
        _REPO_ROOT
        / "packages"
        / "shared"
        / "fixtures"
        / "mock_cards.json"
    )

    arxiv_oai_url: str = "https://oaipmh.arxiv.org/oai"
    arxiv_crawl_delay_seconds: float = 3.0
    arxiv_categories: list[str] = [
        "cs.AI",
        "cs.LG",
        "cs.CL",
        "cs.CV",
        "cs.IR",
        "cs.RO",
        "cs.NE",
        "stat.ML",
    ]
    ingest_sources: list[str] = ["huggingface", "hackernews", "arxiv"]
    semantic_scholar_api_key: str | None = None
    # Admission gate (app/services/sources/admission.py): only significant + interesting papers are stored
    admission_enabled: bool = True
    admission_threshold: float = 0.45
    admission_lookup_cap: int = 1500
    # Semantic interest via the Fireworks reranker (sources/reranker.py); uses FIREWORKS_API_KEY.
    admission_reranker_enabled: bool = True
    openalex_api_key: str | None = None

    # Prometheus / Grafana Cloud scrape token for GET /metrics (app/metrics.py). Unset → 404.
    metrics_token: str | None = None
    # Direct Grafana Cloud OTLP/HTTP push (uses the exact OTEL_* env vars Grafana Cloud generates).
    otel_service_name: str = "lekt-api"
    otel_exporter_otlp_endpoint: str | None = None
    otel_exporter_otlp_headers: str | None = None
    otel_metrics_export_interval_seconds: int = 60

    # Upstash Redis (REST): shared cache + rate limits. Unset → both are skipped (local dev, tests, CI).
    upstash_redis_rest_url: str | None = None
    upstash_redis_rest_token: str | None = None
    rate_limit_per_minute: int = 60
    rate_limit_heavy_per_minute: int = 20
    rate_limit_auth_per_minute: int = 20
    rate_limit_audio_per_minute: int = 10
    cache_ttl_stats: int = 600
    cache_ttl_paper: int = 3600
    cache_ttl_search: int = 600
    cache_ttl_stream: int = 600
    max_anonymous_feed_offset: int = 300
    expose_openapi_docs: bool = False

    # Card/overlay LLM: any OpenAI-compatible chat API (app/services/llm_client.py). Default: Meta Muse
    # Ember 1.1. Unset LLM_API_KEY → no LLM cards, deterministic summaries only.
    llm_api_key: str | None = None
    llm_base_url: str = "https://api.meta.ai/v1"
    llm_model: str = "muse-ember-1.1"
    llm_timeout_seconds: float = 240.0
    # minimal | low | medium | high | xhigh | max (Muse Ember defaults to max, which burns output tokens)
    llm_reasoning_effort: str = "low"
    llm_json_object: bool = False  # send response_format json_object (Fireworks yes; Meta doesn't document it)
    llm_prompt_version: str = "v3"  # v1 = terse original, v2 = plain-English style guide, v3 = human Substack editor + source-aware

    # Fireworks: embeddings + admission reranker only (budget ~$1/month). Not used for chat.
    fireworks_api_key: str | None = None
    fireworks_base_url: str = "https://api.fireworks.ai/inference/v1"
    fireworks_embed_model: str = "accounts/fireworks/models/qwen3-embedding-8b"


settings = Settings()
