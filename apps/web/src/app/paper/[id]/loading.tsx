export default function PaperLoading() {
  return (
    <div className="min-h-screen w-full bg-canvas text-textPrimary">
      <header className="sticky top-0 z-30 border-b border-borderSubtle bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-8">
          <div className="h-5 w-16 animate-pulse rounded bg-elevated" />
          <div className="h-7 w-32 animate-pulse rounded-lg bg-elevated" />
          <div className="h-7 w-16 animate-pulse rounded-lg bg-elevated" />
        </div>
      </header>
      <div className="mx-auto max-w-[68ch] px-4 py-12 sm:px-8">
        <div className="h-4 w-40 animate-pulse rounded bg-elevated" />
        <div className="mt-4 h-9 w-11/12 animate-pulse rounded bg-elevated" />
        <div className="mt-2 h-9 w-3/4 animate-pulse rounded bg-elevated" />
        <div className="mt-4 h-4 w-56 animate-pulse rounded bg-elevated" />
        <div className="mt-8 space-y-3">
          <div className="h-4 w-full animate-pulse rounded bg-elevated" />
          <div className="h-4 w-11/12 animate-pulse rounded bg-elevated" />
          <div className="h-4 w-5/6 animate-pulse rounded bg-elevated" />
        </div>
      </div>
    </div>
  );
}
