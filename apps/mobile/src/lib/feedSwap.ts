// Cache-first feeds show the saved list instantly, then the server answers. Replacing the list
// when the order differs made the feed visibly reshuffle under the reader ("one screen shows and
// suddenly the feed changes"). Only swap when nothing visible would move; otherwise hold it.

type WithId = { paper: { id: string } };

const TOP = 10;

export function freshDecision(
  shown: WithId[],
  fresh: WithId[]
): { action: "replace" | "hold"; newCount: number } {
  const shownIds = new Set(shown.map((i) => i.paper.id));
  const newCount = fresh.filter((i) => !shownIds.has(i.paper.id)).length;
  if (shown.length === 0) return { action: "replace", newCount };
  const n = Math.min(shown.length, fresh.length, TOP);
  for (let i = 0; i < n; i += 1) {
    if (shown[i].paper.id !== fresh[i].paper.id) return { action: "hold", newCount };
  }
  return { action: "replace", newCount };
}
