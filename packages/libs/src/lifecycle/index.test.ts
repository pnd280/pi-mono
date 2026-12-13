import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vite-plus/test";

import { createSdkSession, createSdkWorkspace } from "../validation/sdk-session/index.ts";
import { joinLifecycle } from "./index.ts";

it("revokes every participant exactly once before any cleanup, even when a revoke throws", async () => {
  const log: string[] = [];
  const disposers: (() => void)[] = [];

  const participant = (id: string, revoke: () => void) => (pi: ExtensionAPI) => {
    disposers.push(
      joinLifecycle(pi, { id }).onSessionShutdown(
        () => {
          log.push(`revoke ${id}`);
          revoke();
        },
        () => void log.push(`cleanup ${id}`)
      )
    );
  };

  const { session, errors } = await createSdkSession(
    await createSdkWorkspace("pi-libs-lifecycle-"),
    {
      extensions: [
        participant("c", () => {}),
        participant("a", () => {
          throw new Error("a revoke failed");
        }),
        participant("b", () => {})
      ],
      mode: "rpc"
    }
  );

  await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
  for (const dispose of disposers) dispose();

  expect(log).toEqual(["revoke a", "revoke b", "revoke c", "cleanup c", "cleanup a", "cleanup b"]);
  expect(errors).toMatchObject([{ event: "session_shutdown", error: "a revoke failed" }]);
  errors.length = 0;
});
