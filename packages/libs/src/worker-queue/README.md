# Worker queue

[Library index](../../README.md#usage)

Run jobs one at a time on one worker thread that starts on first use. [`SerialWorkerQueue`](index.ts) (`@pi-mono/libs/worker-queue`) owns the worker's lifecycle; each caller keeps its own request protocol.

## Behaviour

- `run(use)` starts `use` after every earlier job has settled, whether it resolved or rejected, and returns its result.
- `slot.acquire()` returns the running worker, or starts one and waits for the optional `start` callback, and keeps it referenced until the job settles. A rejected `start` terminates the new worker and rejects `acquire`.
- After the job settles, an acquired worker is unreferenced, so it does not keep the process alive, and it is terminated after 30 seconds without a job.
- `slot.retire()` terminates the job's worker; the next job starts a new one. A worker `error` also terminates it, and an exit releases it. A stopping worker never releases a replacement.
- Workers run TypeScript entries with Node's type stripping. Worker entries load without Pi's loader, so they cannot import Pi host packages.

## Usage

```ts
import { SerialWorkerQueue } from "@pi-mono/libs/worker-queue";

const queue = new SerialWorkerQueue(new URL("./worker.ts", import.meta.url));

const result = await queue.run(async (slot) => request(await slot.acquire()));
```

The consumers below show complete `request` implementations, which own their listeners, terminal events, cancellation, and deadlines.

## Caller responsibilities

- Own the message protocol, listeners, deadlines, cancellation, and error mapping of each request. Remove request listeners before the job settles.
- Check cancellation again after `acquire` resolves: an abort during acquisition fires before request listeners exist.
- Call `slot.retire()` when the worker can no longer be trusted, for example after an abort or a missed deadline.
- Own admission limits and any sharing of the queue across extension loads.

Consumers: [pi-prompt-manager collection processing](../../../extensions/pi-prompt-manager/src/storage/processing.ts) and [pi-tool-display bounded diffs](../../../extensions/pi-tool-display/src/bounded-diff/processor.ts).
