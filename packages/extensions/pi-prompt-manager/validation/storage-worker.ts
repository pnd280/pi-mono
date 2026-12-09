import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";

import { FileRepository } from "../src/storage/repository.ts";

const [cwd = "", agentDir = "", label = ""] = process.argv.slice(2);
const message = () => new Promise((resolve) => process.once("message", resolve));
const repository = await FileRepository.create({
  cwd,
  agentDir,
  retention: 250,
  lockTimeoutMs: STEP_TIMEOUT_MS,
  hooks: {
    beforeRename: async () => {
      const release = message();
      process.send?.("holding");
      await release;
    }
  }
});

const start = message();
process.send?.("ready");
await start;

const result = await repository.mutate(
  "drafts",
  { kind: "add", text: label, recordedAt: "2026-01-01T12:00:00.000Z" },
  { signal: new AbortController().signal, atomic: (write) => write() }
);

if (result.status !== "committed")
  throw new Error(
    `Worker ${label} mutation failed: ${result.status === "failed" ? result.message : result.status}`
  );

process.disconnect?.();
