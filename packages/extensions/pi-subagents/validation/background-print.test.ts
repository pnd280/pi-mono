import { readFile } from "node:fs/promises";

import { contentText } from "@earendil-works/pi-ai";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { expect, test as caseTest } from "vite-plus/test";

import { RESULT_MESSAGE } from "../src/constants.ts";
import { expectChildUsageOnce, withPrint } from "./fixture.ts";

const test = caseTest.skipIf(process.platform !== "linux").concurrent;

test.each([
  ["print", "background-pair", 2],
  ["json", "background-pair", 2],
  ["print", "background-settle-error", 1],
  ["json", "background-settle-error", 1],
  ["print", "background-busy-error", 1],
  ["json", "background-busy-error", 1]
] as const)(
  "consumes each background completion before %s exits after %s",
  async (mode, scenario, count) => {
    const args = (directory: string) => [
      ...(mode === "json" ? ["--mode", "json"] : []),
      "--session",
      `${directory}/supervisor.jsonl`,
      scenario
    ];

    await withPrint(args, async (run, directory) => {
      const { stdout } = await run;
      expect(stdout).toContain(`background results ${count}`);
      const entries = parseSessionEntries(await readFile(`${directory}/supervisor.jsonl`, "utf8"));
      const results = entries.flatMap((entry, index) =>
        entry.type === "custom_message" && entry.customType === RESULT_MESSAGE ? [index] : []
      );

      for (const [index, result] of results.entries()) {
        const reply = entries.findIndex(
          (entry) =>
            entry.type === "message" &&
            entry.message.role === "assistant" &&
            contentText(entry.message.content).includes(`background results ${index + 1}`)
        );
        expect(reply).toBeGreaterThan(result);
        expect(reply).toBeLessThan(results[index + 1] ?? entries.length);
      }

      expectChildUsageOnce(entries, count);
    });
  }
);
