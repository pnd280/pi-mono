import { lazyImport } from "@pi-mono/libs/lazy-import";

import type { BorrowedToolResult, DisplayCall, SavedOutput } from "../contracts.ts";
import { record } from "../values.ts";
import type { TranscriptCoordinator } from "./coordinator.ts";

const CACHE_ENTRIES = 8;

const loadReader = lazyImport(() => import("../observation/saved-output.ts"));

export class SavedOutputs {
  private cache = new Map<string, SavedOutput>();
  private pending = new Map<string, Promise<SavedOutput>>();
  private evicted = new WeakSet<SavedOutput>();

  constructor(private coordinator: TranscriptCoordinator) {}

  retain(call: DisplayCall, result: BorrowedToolResult): void {
    if (!call.adapter.savedOutput) return;
    const { fullOutputPath: path, fullOutputError } = record(result.details);
    if (typeof path === "string") this.coordinator.setSavedPath(call, path);
    else if (typeof fullOutputError === "string") this.coordinator.setSavedPath(call, undefined);
  }

  refresh(call: DisplayCall): void {
    const path = call.savedPath;
    if (!path || !call.expanded || call.lifecycle !== "complete") return;

    if (call.savedOutput?.path === path && !call.savedOutput.retryable) {
      const cached = this.cache.get(path);

      if (cached) {
        this.cache.delete(path);
        this.cache.set(path, cached);
      }

      return;
    }

    this.coordinator.setSavedOutput(call, undefined);
    void this.load(path)
      .then((output) => {
        if (call.savedPath !== path || this.evicted.has(output)) return;
        this.coordinator.setSavedOutput(call, output);
      })
      .catch(() => {});
  }

  private load(path: string): Promise<SavedOutput> {
    const cached = this.cache.get(path);

    if (cached) {
      this.cache.delete(path);
      this.cache.set(path, cached);

      return Promise.resolve(cached);
    }

    const pending = this.pending.get(path);
    if (pending) return pending;
    if (this.pending.size >= CACHE_ENTRIES)
      return Promise.resolve({
        path,
        notice: "Saved-output loading limit reached; expand again to retry.",
        retryable: true
      });
    const promise = this.loadOutput(path).finally(() => this.pending.delete(path));
    this.pending.set(path, promise);

    return promise;
  }

  private async loadOutput(path: string): Promise<SavedOutput> {
    const output = await (await loadReader()).readSavedOutput(path);
    if (this.cache.size >= CACHE_ENTRIES) this.evictOldest();
    this.cache.set(path, output);

    return output;
  }

  private evictOldest(): void {
    const oldest = this.cache.entries().next();
    if (oldest.done) return;
    const [path, output] = oldest.value;
    this.cache.delete(path);
    this.evicted.add(output);
    for (const call of this.coordinator.calls.values())
      if (call.savedOutput?.path === path) this.coordinator.setSavedOutput(call, undefined);
  }

  dispose(): void {
    this.cache.clear();
    this.pending.clear();
  }
}
