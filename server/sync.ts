import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { loadStorageConfig } from "./storage.ts";
import type { SyncState } from "./types.ts";

const BUNDLED_FT = resolve(import.meta.dir, "..", "node_modules", ".bin", "ft");

// `ft` redraws its spinner with `\r\x1b[K  ⠋ …`; strip the escapes and the braille frame.
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const SPINNER = /^[\u2800-\u28ff]\s*/;

function clean(segment: string): string {
  const line = segment.slice(segment.lastIndexOf("\r") + 1);
  return line.replace(ANSI, "").trim().replace(SPINNER, "");
}

function compareSemverDesc(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

/**
 * Locates the `ft` binary: respects `FT_BIN`, then the bundled `fieldtheory`
 * dependency (`node_modules/.bin/ft`), then `$PATH`, then installed nvm Node
 * versions and common user bin directories.
 */
export function resolveFtBin(
  env: Record<string, string | undefined> = process.env,
  { bundledPath = BUNDLED_FT }: { bundledPath?: string } = {},
): string {
  const explicit = env.FT_BIN?.trim();
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`FT_BIN not found: ${explicit}`);
    return explicit;
  }

  if (bundledPath && existsSync(bundledPath)) return bundledPath;

  const onPath = Bun.which("ft");
  if (onPath) return onPath;

  const home = homedir();
  const nvmDir = env.NVM_DIR?.trim() || join(home, ".nvm");
  const nvmVersions = join(nvmDir, "versions", "node");
  try {
    const versions = readdirSync(nvmVersions).sort(compareSemverDesc);
    for (const version of versions) {
      const candidate = join(nvmVersions, version, "bin", "ft");
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    // nvm not installed or unreadable
  }

  for (const candidate of [
    join(home, ".bun", "bin", "ft"),
    join(home, ".local", "bin", "ft"),
    "/opt/homebrew/bin/ft",
    "/usr/local/bin/ft",
  ]) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error('Executable "ft" not found. Run `bun install` or set FT_BIN=/path/to/ft in .env.');
}

/** Ensures `#!/usr/bin/env node` inside `ft` resolves cleanly, falling back to Bun if Node isn't installed. */
function ftCommand(binPath: string): { cmd: string[]; env: Record<string, string | undefined> } {
  let env: Record<string, string | undefined> = process.env;
  if (isAbsolute(binPath)) {
    const binDir = dirname(binPath);
    const current = process.env.PATH ?? "";
    const parts = current ? current.split(delimiter) : [];
    if (parts[0] !== binDir) {
      env = { ...process.env, PATH: [binDir, ...parts.filter((p) => p !== binDir)].join(delimiter) };
    }
  }
  const hasNode = Boolean(Bun.which("node", { PATH: env.PATH }));
  return {
    cmd: hasNode ? [binPath, "sync"] : [process.execPath, binPath, "sync"],
    env,
  };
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
      const { cmd, env } = ftCommand(resolveFtBin());
      // stdin ignored: a prompt reads EOF and aborts instead of hanging the run.
      const child = Bun.spawn(cmd, {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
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

if (import.meta.main) {
  const { cmd, env } = ftCommand(resolveFtBin());
  const syncProc = Bun.spawn(cmd, {
    stdio: ["inherit", "inherit", "inherit"],
    env,
  });
  const syncCode = await syncProc.exited;
  if (syncCode !== 0) process.exit(syncCode);

  if (loadStorageConfig()) {
    const pushProc = Bun.spawn([process.execPath, "run", join(import.meta.dir, "push-media.ts"), "--evict"], {
      stdio: ["inherit", "inherit", "inherit"],
    });
    process.exit(await pushProc.exited);
  }
}
