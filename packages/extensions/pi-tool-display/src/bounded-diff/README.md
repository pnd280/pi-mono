# Bounded patch generation

[pi-tool-display](../../README.md) · [Diff view](../rendering/diff-view/README.md)

Compare two file versions without blocking the main thread, within caller-chosen byte and time budgets. [`createBoundedPatch`](index.ts) returns a unified patch or a status that says why there is none.

## Behaviour

`createBoundedPatch` asynchronously generates unified patches, normalising CRLF to LF and returning `binary` for NULs. The module does not read files; callers supply complete source text.

One shared off-main-thread worker serialises requests through the [worker queue](../../../../libs/src/worker-queue/README.md). Request timeouts exclude queue wait. Worker startup has a separate 5-second deadline, so a request that starts a worker can wait that long before its own timeout begins. An idle worker does not keep the process alive.

Active and waiting inputs share a 64 MiB accounting budget, `PATCH_QUEUE_BYTES`, which charges 1 KiB for each request and two bytes for each UTF-16 code unit of its path and sources. It is not a process-memory bound. The [bounded diff work decision](../../docs/adr/0004-bound-diff-work-on-and-off-the-main-thread.md#shared-patch-worker) records why every consumer shares one worker. Results use these statuses:

| Status             | Meaning                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `ready`            | The `patch` field holds the unified diff.                             |
| `source-too-large` | Either source exceeds `maxSourceBytes`.                               |
| `binary`           | Either source contains NUL.                                           |
| `budget-exceeded`  | The timeout elapsed, the timeout is zero, or the edit budget ran out. |
| `patch-too-large`  | The patch exceeds `maxPatchBytes`.                                    |
| `queue-full`       | Admitting the request would exceed the shared accounting budget.      |
| `worker-failed`    | Worker startup, execution, or messaging failed.                       |

## Usage

```ts
import { createBoundedPatch } from "./bounded-diff/index.ts";

const result = await createBoundedPatch({
  path: "src/index.ts",
  before,
  after,
  maxSourceBytes: 1024 * 1024,
  maxPatchBytes: 64 * 1024,
  maxEditLength: 10_000,
  contextLines: 3,
  timeoutMs: 2000
});

if (result.status === "ready") show(result.patch);
else warn(`No diff: ${result.status}`);
```

## Caller responsibilities

Supply one options object:

| Option            | Meaning                                         |
| ----------------- | ----------------------------------------------- |
| `path`            | Path used for the patch headers.                |
| `before`, `after` | The two source versions to compare.             |
| `maxSourceBytes`  | Byte limit applied to each source.              |
| `maxPatchBytes`   | Byte limit applied to the generated patch.      |
| `maxEditLength`   | Edit-distance budget for the comparison.        |
| `contextLines`    | Context lines kept around each change.          |
| `timeoutMs`       | Deadline for the request, excluding queue wait. |

- Choose budget values.
- Classify the change and translate result statuses into diagnostics in the consumer.

Related: patch parsing belongs to [`patch.ts`](../patch.ts), and rendering belongs to the [diff view](../rendering/diff-view/README.md).
