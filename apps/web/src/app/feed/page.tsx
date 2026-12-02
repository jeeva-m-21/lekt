import { FeedList } from "@/components/FeedList";

export default function FeedPage() {
  // Render immediately so clicking /feed from the landing page never blocks on Render cold-boot;
  // FeedList fetches live papers client-side with a skeleton state.
  return <FeedList items={[]} />;
}
