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
    db_fallback_to_mock: bool = True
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
    cors_origin_regex: str | None = r"^https://(.*\.vercel\.app|lekt\.jeeva\.website)$"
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
    openalex_api_key: str | None = None

    fireworks_api_key: str | None = None
    fireworks_base_url: str = "https://api.fireworks.ai/inference/v1"
    fireworks_embed_model: str = "accounts/fireworks/models/qwen3-embedding-8b"
    fireworks_llm_model: str = "accounts/fireworks/models/minimax-m3p1-flash"


settings = Settings()
