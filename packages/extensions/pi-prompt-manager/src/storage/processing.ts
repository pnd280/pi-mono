import { SerialWorkerQueue } from "@pi-mono/libs/worker-queue";

import { PromptError, type Snapshot } from "../model.ts";
import { readCollection, updateCollection } from "./collection.ts";

type ReadParameters = Parameters<typeof readCollection>[0];

type UpdateParameters = Parameters<typeof updateCollection>[0];

type ReadOptions = ReadParameters & { signal?: AbortSignal };

type UpdateOptions = UpdateParameters & { signal?: AbortSignal };

/** Structured cloning delivers a Buffer to the worker as a plain Uint8Array. */
type WorkerInput<Options> = Omit<Options, "raw"> & { raw: Uint8Array | undefined };

type ReadInput = WorkerInput<ReadParameters>;

type UpdateInput = WorkerInput<UpdateParameters>;

type UpdateResult = ReturnType<typeof updateCollection>;

export type CollectionRequest =
  | { kind: "read"; options: ReadInput }
  | { kind: "update"; options: UpdateInput };

export type CollectionResponse =
  | { status: "success"; value: Snapshot | UpdateResult }
  | { status: "error"; message: string };

const workerThreshold = 1024 * 1024;

const queue = new SerialWorkerQueue(new URL("./collection-worker.ts", import.meta.url));

/** Process one request on the shared collection worker, after earlier requests. */
function processRequest(request: CollectionRequest, signal?: AbortSignal) {
  return queue.run(async (slot): Promise<Snapshot | UpdateResult> => {
    signal?.throwIfAborted();
    const worker = await slot.acquire();
    // An abort while acquiring fired before the listener below exists.
    signal?.throwIfAborted();

    return new Promise((resolve, reject) => {
      const finish = (error: unknown, value?: Snapshot | UpdateResult) => {
        signal?.removeEventListener("abort", aborted);
        worker.off("message", received);
        worker.off("error", failed);
        worker.off("exit", exited);
        if (value !== undefined) resolve(value);
        else reject(error);
      };

      const aborted = () => {
        void slot.retire();
        finish(signal?.reason);
      };

      const failed = (error: Error) => finish(error);
      const exited = () =>
        finish(new PromptError("Collection processing stopped before completion."));

      // This protocol is private to our worker, not input supplied by stored documents.
      const received = (response: CollectionResponse) => {
        if (response.status === "success") finish(undefined, response.value);
        else finish(new PromptError(response.message));
      };

      signal?.addEventListener("abort", aborted, { once: true });
      worker.once("message", received);
      worker.once("error", failed);
      worker.once("exit", exited);

      // Never transfer a borrowed Buffer's backing store (which may also be pooled).
      const raw =
        request.options.raw === undefined ? undefined : Uint8Array.from(request.options.raw);
      worker.postMessage(
        { ...request, options: { ...request.options, raw } },
        raw ? [raw.buffer] : []
      );
    });
  });
}

export async function readCollectionAsync({ signal, ...options }: ReadOptions): Promise<Snapshot> {
  signal?.throwIfAborted();
  if ((options.raw?.length ?? 0) < workerThreshold) return readCollection(options);
  const result = await processRequest({ kind: "read", options }, signal);
  if (result.status !== "ready") throw new PromptError("Unexpected collection processing result.");

  return result;
}

export async function updateCollectionAsync({
  signal,
  ...options
}: UpdateOptions): Promise<UpdateResult> {
  signal?.throwIfAborted();
  if ((options.raw?.length ?? 0) < workerThreshold) return updateCollection(options);
  const result = await processRequest({ kind: "update", options }, signal);
  if (result.status === "ready") throw new PromptError("Unexpected collection processing result.");

  return result;
}
