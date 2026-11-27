import { loadInitialFeed } from "@/lib/feed";
import { FeedList } from "@/components/FeedList";

export default async function HomePage() {
  const { data } = await loadInitialFeed();

  return <FeedList items={data.items} />;
}
