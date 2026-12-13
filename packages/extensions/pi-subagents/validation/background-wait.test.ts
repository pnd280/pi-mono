import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { contentText } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { expect, test } from "vite-plus/test";

import { JOB_RESULT_MESSAGE, RESULT_MESSAGE } from "../src/contract.ts";
import { bounded } from "./fixture.ts";
import { interactiveSupervisor, settle } from "./interactive.ts";

function messages(session: AgentSession, customType: string) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "custom_message" && entry.customType === customType
        ? [contentText(entry.content)]
        : []
    );
}

function replies(session: AgentSession) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "message" && entry.message.role === "assistant"
        ? [contentText(entry.message.content)]
        : []
    );
}

async function waiting(session: AgentSession, count: number) {
  await settle(() =>
    expect(
      replies(session).filter((text) =>
        text.startsWith("Supervisor finished; background results 0")
      )
    ).toHaveLength(count)
  );
  expect(session.isStreaming).toBe(true);
}

test.skipIf(process.platform !== "linux")(
  "a held job's result continues the waiting run, and Esc ends the wait while a background task continues",
  async () => {
    const host = await interactiveSupervisor({ jobs: true });
    const { session } = host;

    const held = session.prompt("held-job-barrier");
    await waiting(session, 1);
    await writeFile(join(host.cwd, "job-release"), "");
    await bounded(held, "the held run");
    expect(messages(session, JOB_RESULT_MESSAGE)).toEqual([
      expect.stringContaining("Fixture job output")
    ]);
    expect(replies(session).at(-1)).toMatch(/^Supervisor finished; background results 1/);

    const late = session.prompt("background-late");
    await waiting(session, 2);
    host.send("\u001b");
    await bounded(late, "the run after Esc");
    expect(session.isStreaming).toBe(false);
    expect(messages(session, RESULT_MESSAGE)).toEqual([]);

    await writeFile(join(host.cwd, "run-release"), "");
    await settle(() =>
      expect(messages(session, RESULT_MESSAGE)).toEqual([expect.stringContaining("Fixture reply")])
    );
    await settle(() => expect(replies(session).at(-1)).toBe("Idle continuation prepared: true"));
  }
);
