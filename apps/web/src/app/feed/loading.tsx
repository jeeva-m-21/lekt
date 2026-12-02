export default function FeedLoading() {
  return (
    <div className="min-h-screen bg-canvas text-textPrimary">
      <div className="mx-auto flex max-w-[1040px] gap-8 px-4 py-6 sm:px-6">
        {/* Sidebar skeleton (desktop) */}
        <aside className="hidden w-[220px] shrink-0 space-y-4 lg:block">
          <div className="h-7 w-24 animate-pulse rounded-md bg-surface" />
          <div className="space-y-2 pt-4">
            <div className="h-8 w-full animate-pulse rounded-lg bg-surface" />
            <div className="h-8 w-full animate-pulse rounded-lg bg-surface" />
            <div className="h-8 w-3/4 animate-pulse rounded-lg bg-surface" />
          </div>
        </aside>

        {/* Main feed skeleton */}
        <main className="min-w-0 flex-1 space-y-4">
          <div className="flex items-center justify-between border-b border-borderSubtle pb-4">
            <div className="h-7 w-40 animate-pulse rounded-md bg-surface" />
            <div className="h-8 w-48 animate-pulse rounded-lg bg-surface" />
          </div>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-borderSubtle bg-surface p-6 space-y-3"
            >
              <div className="h-3 w-44 animate-pulse rounded bg-elevated" />
              <div className="h-6 w-4/5 animate-pulse rounded bg-elevated" />
              <div className="h-4 w-full animate-pulse rounded bg-elevated" />
              <div className="h-4 w-2/3 animate-pulse rounded bg-elevated" />
            </div>
          ))}
        </main>
      </div>
    </div>
  );
}
