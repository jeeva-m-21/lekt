"""Last-write-wins per-paper state (liked / queued / saved) from a user's interaction log.

Three independent channels, each decided by the newest client timestamp among its own events:
like/unlike → ``liked``, bookmark/unbookmark → ``bookmarked`` (the Queue), save/unsave → ``saved``
(in a collection). Saves used to be folded into ``bookmarked``, so a paper saved on one device
showed up in the Queue on another.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from uuid import UUID

from app.db_common import normalize_ts
from app.schemas import SyncPaperStateOut

CHANNELS: dict[str, tuple[str, bool]] = {
    "like": ("liked", True),
    "unlike": ("liked", False),
    "bookmark": ("bookmarked", True),
    "unbookmark": ("bookmarked", False),
    "save": ("saved", True),
    "unsave": ("saved", False),
}
STATE_TYPES = tuple(CHANNELS)


@dataclass(frozen=True)
class StateEvent:
    paper_id: UUID
    interaction_type: str
    client_ts: datetime
    server_ts: datetime


@dataclass
class _Entry:
    values: dict[str, bool] = field(default_factory=dict)
    stamps: dict[str, datetime] = field(default_factory=dict)
    updated_at: datetime | None = None


def compute_paper_states(
    events: Iterable[StateEvent], since: datetime | None = None
) -> list[SyncPaperStateOut]:
    entries: dict[UUID, _Entry] = {}
    for ev in sorted(events, key=lambda e: normalize_ts(e.client_ts)):
        channel = CHANNELS.get(ev.interaction_type)
        if channel is None:
            continue
        name, value = channel
        ev_ts, srv_ts = normalize_ts(ev.client_ts), normalize_ts(ev.server_ts)
        entry = entries.setdefault(ev.paper_id, _Entry())
        if name not in entry.stamps or ev_ts >= entry.stamps[name]:
            entry.values[name] = value
            entry.stamps[name] = ev_ts
        if entry.updated_at is None or srv_ts > entry.updated_at:
            entry.updated_at = srv_ts

    norm_since = normalize_ts(since) if since is not None else None
    out = [
        SyncPaperStateOut(
            paper_id=paper_id,
            liked=entry.values.get("liked", False),
            bookmarked=entry.values.get("bookmarked", False),
            saved=entry.values.get("saved", False),
            updated_at=entry.updated_at,
        )
        for paper_id, entry in entries.items()
        if entry.updated_at is not None and (norm_since is None or entry.updated_at >= norm_since)
    ]
    out.sort(key=lambda s: s.updated_at)
    return out
