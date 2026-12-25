"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] p-6">
      <div className="card-surface rounded-2xl p-8 max-w-md text-center space-y-3">
        <h1 className="font-display text-2xl">Something went wrong</h1>
        <p className="text-[13.5px] text-[var(--ink-muted)]">Your cart and orders are safe on the server.</p>
        <button
          type="button"
          onClick={reset}
          className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
