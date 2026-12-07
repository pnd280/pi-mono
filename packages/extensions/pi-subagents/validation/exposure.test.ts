import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vite-plus/test";

import type { RpcRecord } from "../src/child/rpc-records.ts";
import { withFixture } from "./fixture.ts";

function notifies(text: string): (record: RpcRecord) => boolean {
  return (record) =>
    record.type === "extension_ui_request" &&
    record.method === "notify" &&
    record.message.includes(text);
}

test.skipIf(process.platform !== "linux")(
  "keeps tools inactive that an earlier extension turned off at session start, although --tools activates them again on each registration",
  async () => {
    await withFixture(
      async (directory, start) => {
        await writeFile(join(directory, "agent", "subagent-docs.md"), "FIXTURE_SUBAGENT_DOCS\n");
        const host = await start({
          args: ["--tools", "read,subagent,subagent_abort,job,job_abort"]
        });
        await host.prompt("report-subagent-tools");
        expect(await host.lastText()).toBe("subagent tools: false false");
        await host.prompt("report-job-tools");
        expect(await host.lastText()).toBe("job tools: false false");
        expect(
          host.records.some(notifies("denied active tools: subagent subagent_abort job job_abort"))
        ).toBe(true);
        expect(host.records.some(notifies("FIXTURE_SUBAGENT_DOCS"))).toBe(true);
      },
      {
        settings: { "ext.pi-subagents": { jobs: true, maxDepth: 2, docs: ["subagent-docs.md"] } },
        earlierExtensions: [fileURLToPath(new URL("./deny-tools.ts", import.meta.url))]
      }
    );
  }
);
