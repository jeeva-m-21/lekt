import { PaperDetailLoader } from "@/components/PaperDetailLoader";

export default async function PaperDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // Render immediately without blocking SSR on Render; PaperDetailLoader hydrates
  // from sessionStorage cache and fetches /v1/papers/:id client-side.
  return <PaperDetailLoader paperId={id} initialItem={null} />;
}
