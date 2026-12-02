import { performance } from "node:perf_hooks";
import { clearTimeout, setTimeout } from "node:timers";
import type { Worker } from "node:worker_threads";

import { SerialWorkerQueue } from "@pi-mono/libs/worker-queue";

import type { BoundedPatchOptions, BoundedPatchResult } from "./index.ts";

type WorkerResponse = BoundedPatchResult | { status: "online" };

export const PATCH_QUEUE_BYTES = 64 * 1024 * 1024;

const REQUEST_OVERHEAD_BYTES = 1024;
const STARTUP_MS = 5000;

function receive(
  worker: Worker,
  timeoutMs: number,
  options?: BoundedPatchOptions
): Promise<WorkerResponse | undefined> {
  return new Promise((resolve) => {
    const deadline = performance.now() + timeoutMs;
    const timer = setTimeout(() => finish(), timeoutMs);

    const finish = (response?: WorkerResponse) => {
      clearTimeout(timer);
      worker.off("message", received);
      worker.off("error", failed);
      worker.off("exit", failed);
      resolve(response);
    };

    const failed = () => finish({ status: "worker-failed" });
    const received = (response: WorkerResponse) =>
      finish(performance.now() <= deadline ? response : undefined);
    worker.once("message", received);
    worker.once("error", failed);
    worker.once("exit", failed);
    if (options) worker.postMessage(options);
  });
}

class PatchProcessor {
  private readonly queue = new SerialWorkerQueue(new URL("./worker.ts", import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    start: async (worker) => {
      if ((await receive(worker, STARTUP_MS))?.status !== "online")
        throw new Error("The diff worker did not start.");
    }
  });
  private retainedBytes = 0;

  run(options: BoundedPatchOptions): Promise<BoundedPatchResult> {
    const bytes =
      REQUEST_OVERHEAD_BYTES +
      2 * (options.before.length + options.after.length + options.path.length);
    if (this.retainedBytes + bytes > PATCH_QUEUE_BYTES)
      return Promise.resolve({ status: "queue-full" });
    this.retainedBytes += bytes;
    const result = this.queue.run(async (slot): Promise<BoundedPatchResult> => {
      try {
        const response = await receive(await slot.acquire(), options.timeoutMs, options);
        if (response && response.status !== "online" && response.status !== "worker-failed")
          return response;
        await slot.retire();

        return { status: response ? "worker-failed" : "budget-exceeded" };
      } catch {
        await slot.retire();

        return { status: "worker-failed" };
      }
    });

    const release = () => {
      this.retainedBytes -= bytes;
    };

    void result.then(release, release);

    return result;
  }
}

const processorKey = Symbol.for("pi-mono.bounded-diff");
const shared: typeof globalThis & { [processorKey]?: PatchProcessor } = globalThis;

export function processPatch(options: BoundedPatchOptions): Promise<BoundedPatchResult> {
  let processor = shared[processorKey];

  if (!processor) {
    processor = new PatchProcessor();
    shared[processorKey] = processor;
  }

  return processor.run(options);
}
