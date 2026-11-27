import json
from functools import lru_cache
from pathlib import Path

from app.config import settings
from app.schemas import FeedResponse


@lru_cache(maxsize=4)
def load_mock_feed(path: Path | None = None) -> FeedResponse:
    """Load and validate the shared mock_cards.json fixture."""
    target = path or settings.mock_cards_path
    with target.open("r", encoding="utf-8") as f:
        data = json.load(f)
    return FeedResponse.model_validate(data)


def paginate_mock_feed(
    cursor: str | None = None,
    limit: int = 15,
    path: Path | None = None,
) -> FeedResponse:
    """Return a paginated slice of the mock feed using an integer offset cursor."""
    full_feed = load_mock_feed(path)
    offset = 0
    if cursor is not None:
        try:
            offset = max(0, int(cursor))
        except ValueError:
            offset = 0

    sliced = full_feed.items[offset : offset + limit]
    next_offset = offset + len(sliced)
    next_cursor = str(next_offset) if next_offset < len(full_feed.items) else None
    return FeedResponse(items=sliced, next_cursor=next_cursor)
