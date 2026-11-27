import { notFound } from "next/navigation";
import { loadPaperById } from "@/lib/feed";
import { FullPaperView } from "@/components/FullPaperView";

export const dynamic = "force-dynamic";

export default async function PaperDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const item = await loadPaperById(id);

  if (!item) {
    notFound();
  }

  return <FullPaperView item={item} />;
}
