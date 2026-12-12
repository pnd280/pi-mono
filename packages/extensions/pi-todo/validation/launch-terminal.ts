import { fileURLToPath } from "node:url";

import {
  createPiLaunch,
  createValidationWorkspace,
  ISOLATED_PI_ARGS,
  writeFixtureSettings
} from "@pi-mono/libs/validation/pi-process";
import { runTerminalLauncher } from "@pi-mono/libs/validation/terminal-launcher";

process.exitCode = await runTerminalLauncher({
  args: process.argv.slice(2),
  help: "Usage: launch-terminal.ts <regular|fullscreen> [--reuse <fixture-directory>] [Pi arguments...]\nOffline working-message fixture. Submit seed, then hold to inspect the composed working message.",
  async createWorkspace() {
    return createValidationWorkspace("pi-working-message-", (directory) =>
      writeFixtureSettings(directory, {
        "ext.pi-todo": { collapseWidgetByDefault: true },
        workingMessage: {
          order: ["pi-todo.activity", "fixture.status", "fixture.inactive", "unavailable.activity"]
        },
        compaction: { enabled: false },
        retry: { enabled: false },
        enableAnalytics: false
      })
    );
  },
  async launch(directory) {
    return createPiLaunch({
      directory,
      args: [
        ...ISOLATED_PI_ARGS,
        ..."--no-session --provider working-message-fixture --model offline".split(" "),
        "--no-builtin-tools",
        "-e",
        fileURLToPath(new URL("../index.ts", import.meta.url)),
        "-e",
        fileURLToPath(new URL("./working-message.ts", import.meta.url))
      ]
    });
  },
  describe: (directory) => [
    `Fixture: ${directory}`,
    "Use /working-message, /todos expand, /todos collapse, and /fixture-status [text].",
    "Submit pages for 40 long todos and a scrollable transcript, then open /todos."
  ]
});
