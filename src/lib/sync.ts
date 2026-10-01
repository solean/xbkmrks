import { useCallback, useEffect, useState } from "react";
import { fetchSync, startSync, type SyncState } from "./api.ts";

const POLL_MS = 1000;
/** How long a successful outcome stays up; failures wait to be dismissed. */
const DONE_MS = 5000;

/**
 * Tracks the server's `ft sync` run. `notice` is what the toast shows: live progress, then the
 * outcome of a run this tab watched — a result left over from before the page loaded stays quiet.
 */
export function useSync() {
  const [sync, setSync] = useState<SyncState | null>(null);
  const [watched, setWatched] = useState(false);
  const running = sync?.running ?? false;

  useEffect(() => {
    const controller = new AbortController();
    fetchSync(controller.signal).then(setSync).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!running) return;
    setWatched(true);
    const controller = new AbortController();
    const timer = setInterval(() => {
      fetchSync(controller.signal).then(setSync).catch(() => {});
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [running]);

  const finishedAt = watched && !running && sync?.ok ? sync.finishedAt : null;
  useEffect(() => {
    if (!finishedAt) return;
    const timer = setTimeout(() => setWatched(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [finishedAt]);

  const start = useCallback(() => {
    // Optimistic, so the button reacts before the request lands and no stale outcome flashes.
    setSync({
      running: true,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      ok: null,
      message: "Starting ft sync…",
      added: null,
    });
    startSync()
      .then(setSync)
      .catch((error: Error) =>
        setSync({
          running: false,
          startedAt: null,
          finishedAt: new Date().toISOString(),
          ok: false,
          message: error.message,
          added: null,
        }),
      );
  }, []);

  const dismiss = useCallback(() => setWatched(false), []);

  return { running, notice: watched || running ? sync : null, start, dismiss };
}
