import type * as Pi from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, test, vi } from "vite-plus/test";

import { jobOperations } from "./process.ts";

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const pi = await importOriginal<typeof Pi>();

  return {
    ...pi,
    getShellConfig: () => ({
      shell: "/bin/sh",
      args: ["-c", `echo "$0"; eval "$${pi.SHELL_COMMAND_ENV_VAR}"`],
      commandTransport: "env"
    })
  };
});

test.skipIf(process.platform === "win32")(
  "an env-transport shell receives the whole command in the supplied environment",
  async () => {
    const chunks: Buffer[] = [];
    const operations = jobOperations({
      shellPath: undefined,
      onData: (data) => chunks.push(data),
      onStopError: (error) => {
        throw error;
      },
      onSpawn: () => () => {},
      onEnd: () => {}
    });

    const result = await operations.exec('echo first\necho "$JOB_FIXTURE"; exit 3', process.cwd(), {
      onData: () => {},
      timeout: STEP_TIMEOUT_MS / 1000,
      env: { JOB_FIXTURE: "supplied" }
    });

    expect(Buffer.concat(chunks).toString()).toBe("/bin/sh\nfirst\nsupplied\n");
    expect(result.exitCode).toBe(3);
  }
);
