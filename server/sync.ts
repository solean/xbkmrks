import type { SyncState } from "./types.ts";

// `ft` redraws its spinner with `\r\x1b[K  ⠋ …`; strip the escapes and the braille frame.
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const SPINNER = /^[\u2800-\u28ff]\s*/;

function clean(segment: string): string {
  const line = segment.slice(segment.lastIndexOf("\r") + 1);
  return line.replace(ANSI, "").trim().replace(SPINNER, "");
}

export class SyncJob {
  readonly state: SyncState = {
    running: false,
    startedAt: null,
    finishedAt: null,
    ok: null,
    message: null,
    added: null,
  };

  /** `afterSync` refreshes the index and resolves to the number of bookmarks it gained. */
  constructor(private readonly afterSync: (report: (message: string) => void) => Promise<number>) {}

  /** Starts `ft sync` unless a run is already in flight; progress lands in `state`. */
  start(): void {
    if (this.state.running) return;
    Object.assign(this.state, {
      running: true,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      ok: null,
      message: "Starting ft sync…",
      added: null,
    } satisfies SyncState);
    void this.run();
  }

  private async run() {
    let last = "";
    try {
      // stdin ignored: a prompt reads EOF and aborts instead of hanging the run.
      const child = Bun.spawn(["ft", "sync"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const note = (line: string) => {
        last = line;
        this.state.message = line;
      };
      await Promise.all([this.pump(child.stdout, note), this.pump(child.stderr, note)]);
      const code = await child.exited;
      if (code !== 0) throw new Error(last || `ft sync exited with code ${code}`);

      this.state.added = await this.afterSync((message) => {
        this.state.message = message;
      });
      this.state.ok = true;
      this.state.message =
        this.state.added > 0
          ? `${this.state.added} new bookmark${this.state.added === 1 ? "" : "s"}`
          : "Already up to date";
    } catch (error) {
      this.state.ok = false;
      this.state.message = (error as Error).message;
    } finally {
      this.state.running = false;
      this.state.finishedAt = new Date().toISOString();
      console.log(`ft sync       ${this.state.ok ? "done" : "failed"}: ${this.state.message}`);
    }
  }

  /** Mirrors finished lines to the server log and surfaces the live spinner line as progress. */
  private async pump(stream: ReadableStream<Uint8Array>, note: (line: string) => void) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      pending += decoder.decode(next.value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const raw of lines) {
        const line = clean(raw);
        if (!line) continue;
        console.log(`ft sync       ${line}`);
        note(line);
      }
      // The spinner never ends a line; keep only its latest frame.
      const frame = pending.lastIndexOf("\r");
      if (frame > 0) pending = pending.slice(frame);
      const live = clean(pending);
      if (live) note(live);
    }
  }
}
