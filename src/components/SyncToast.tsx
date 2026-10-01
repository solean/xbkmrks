import { Check, Loader2, TriangleAlert, X } from "lucide-react";
import type { SyncState } from "../lib/api.ts";

export function SyncToast({ sync, onDismiss }: { sync: SyncState; onDismiss: () => void }) {
  const failed = !sync.running && sync.ok === false;
  const title = sync.running ? "Syncing bookmarks" : failed ? "Sync failed" : "Sync complete";
  const icon = sync.running ? (
    <Loader2 className="size-4 animate-spin text-ink-faint [animation-duration:700ms]" strokeWidth={1.75} />
  ) : failed ? (
    <TriangleAlert className="size-4 text-ink-muted" strokeWidth={1.75} />
  ) : (
    <Check className="size-4 text-accent-ink" strokeWidth={2} />
  );

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
      <div className="animate-appear pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl bg-raised py-2.5 ps-3 pe-2 shadow-[var(--shadow-raised)]">
        <span className="mt-px shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          {/* Only the title is live: the progress line below changes every second. */}
          <p role="status" className="text-label font-medium text-ink">
            {title}
          </p>
          {sync.message && (
            <p
              className={`tabular text-caption text-ink-muted ${failed ? "break-words" : "truncate"}`}
              title={sync.message}
            >
              {sync.message}
            </p>
          )}
        </div>
        {!sync.running && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="press grid size-6 shrink-0 place-items-center rounded-md text-ink-faint hover:bg-hover hover:text-ink"
          >
            <X className="size-3.5" strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  );
}
