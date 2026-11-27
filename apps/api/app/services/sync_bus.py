import asyncio
from collections import defaultdict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any
from uuid import UUID


class SyncBus:
    """In-process async pub/sub broadcaster keyed by user_id."""

    def __init__(self, max_queue_size: int = 100) -> None:
        self._max_queue_size = max_queue_size
        self._subscribers: dict[UUID, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(
            set
        )

    def subscribe(self, user_id: UUID) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(
            maxsize=self._max_queue_size
        )
        self._subscribers[user_id].add(queue)
        return queue

    def unsubscribe(
        self, user_id: UUID, queue: asyncio.Queue[dict[str, Any]]
    ) -> None:
        queues = self._subscribers.get(user_id)
        if not queues:
            return
        queues.discard(queue)
        if not queues:
            self._subscribers.pop(user_id, None)

    @asynccontextmanager
    async def subscription(
        self, user_id: UUID
    ) -> AsyncIterator[asyncio.Queue[dict[str, Any]]]:
        queue = self.subscribe(user_id)
        try:
            yield queue
        finally:
            self.unsubscribe(user_id, queue)

    async def publish(
        self,
        user_id: UUID,
        source_device_id: str | None = None,
        server_ts: datetime | None = None,
    ) -> dict[str, Any]:
        ts = server_ts or datetime.now(timezone.utc)
        event: dict[str, Any] = {
            "type": "delta_available",
            "server_ts": ts.isoformat(),
            "source_device_id": source_device_id,
        }
        queues = list(self._subscribers.get(user_id, ()))
        for queue in queues:
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                pass
        return event

    def subscriber_count(self, user_id: UUID | None = None) -> int:
        if user_id is not None:
            return len(self._subscribers.get(user_id, ()))
        return sum(len(q) for q in self._subscribers.values())

    def reset(self) -> None:
        self._subscribers.clear()


sync_bus = SyncBus()
