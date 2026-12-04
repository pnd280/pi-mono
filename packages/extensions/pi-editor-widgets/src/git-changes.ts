import { statSync, watch, type FSWatcher } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type LineCounts = { files: number; added: number; removed: number };

export type GitStats = { unstaged: LineCounts; staged: LineCounts; untracked: number };

const refreshDelayMs = 200;
const refreshTimeoutMs = 2000;

function lineCounts(numstat: string): LineCounts {
  const counts = { files: 0, added: 0, removed: 0 };

  for (const row of numstat.split("\n")) {
    if (!row) continue;
    const [added, removed] = row.split("\t");
    counts.files++;
    counts.added += Number(added) || 0;
    counts.removed += Number(removed) || 0;
  }

  return counts;
}

export class GitChanges {
  private stats: GitStats | undefined;
  private placed = false;
  private pending = false;
  private disposed = false;
  private timer: NodeJS.Timeout | undefined;
  private watcher: FSWatcher | undefined;
  private watched: string | undefined;
  private refreshing: AbortController | undefined;

  constructor(
    private readonly exec: ExtensionAPI["exec"],
    private readonly cwd: () => string,
    private readonly changed: () => void
  ) {}

  get current(): GitStats | undefined {
    return this.stats;
  }

  setPlaced(placed: boolean): void {
    if (placed === this.placed) return;
    this.placed = placed;
    if (placed) this.refresh();
    else this.stop();
  }

  refresh(): void {
    if (!this.placed || this.disposed) return;

    if (this.refreshing) {
      this.pending = true;

      return;
    }

    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, refreshDelayMs);
    this.timer.unref();
  }

  dispose(): void {
    this.disposed = true;
    this.placed = false;
    this.stop();
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = false;
    this.stats = undefined;
    this.unwatch();
    this.refreshing?.abort();
  }

  private unwatch(): void {
    this.watcher?.close();
    this.watcher = undefined;
    this.watched = undefined;
  }

  private watch(gitDir: string): void {
    try {
      const { dev, ino } = statSync(gitDir);
      const identity = `${dev}:${ino}:${gitDir}`;
      if (this.watched === identity) return;
      this.unwatch();
      const watcher = watch(gitDir, (_event, file) => {
        if (file === null || file === "index") this.refresh();
      });
      watcher.on("error", () => {
        if (this.watcher === watcher) this.unwatch();
      });
      watcher.unref();
      this.watcher = watcher;
      this.watched = identity;
    } catch {
      this.unwatch();
    }
  }

  private async run(): Promise<void> {
    const refreshing = new AbortController();
    this.refreshing = refreshing;
    let next: GitStats | undefined;

    try {
      next = await this.read(
        AbortSignal.any([refreshing.signal, AbortSignal.timeout(refreshTimeoutMs)])
      );
    } catch {}

    this.refreshing = undefined;

    if (!refreshing.signal.aborted && !isDeepStrictEqual(next, this.stats)) {
      this.stats = next;
      this.changed();
    }

    if (this.pending) {
      this.pending = false;
      this.refresh();
    }
  }

  private async git(cwd: string, args: string[], signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const result = await this.exec("git", ["--no-optional-locks", ...args], { cwd, signal });
    if (result.code !== 0 || result.killed) throw new Error("git failed");

    return result.stdout;
  }

  private async read(signal: AbortSignal): Promise<GitStats> {
    const cwd = this.cwd();
    const gitDir = (await this.git(cwd, ["rev-parse", "--absolute-git-dir"], signal)).replace(
      /\n$/u,
      ""
    );
    signal.throwIfAborted();
    this.watch(gitDir);
    const diff = ["diff", "--numstat", "--no-relative"];
    const unstaged = lineCounts(await this.git(cwd, diff, signal));
    const staged = lineCounts(await this.git(cwd, [...diff, "--cached"], signal));
    const untracked = await this.git(
      cwd,
      ["ls-files", "--others", "--exclude-standard", "-z", "--", ":/"],
      signal
    );

    return { unstaged, staged, untracked: untracked.split("\0").length - 1 };
  }
}
