import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider, getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it } from "vite-plus/test";

import syspromptRewrite from "../index.ts";

const settings = (rules: unknown[]) => JSON.stringify({ "ext.pi-sysprompt-rewrite": { rules } });

it("rewrites prompt sections and later section patches from global rules only, without changing the saved session", async () => {
  const workspace = await createSdkWorkspace("pi-sysprompt-rewrite-test-");
  const { cwd, agentDir } = workspace;
  await mkdir(join(cwd, ".pi"));
  await writeFile(
    join(agentDir, "settings.json"),
    settings([
      // Without the m flag, ^ and $ only match if rules see the section body without its tags.
      { match: "^MARK-(\\d)$", replace: "SEEN-$1", sections: ["note"] },
      { match: "SEEN-", replace: "CHAINED-" }
    ])
  );
  await writeFile(
    join(cwd, ".pi", "settings.json"),
    settings([{ match: "\\d", replace: "PROJECT" }])
  );

  const requests: string[] = [];
  const faux = fauxProvider({ provider: "faux", models: [{ id: "test" }] });
  faux.setResponses(
    Array.from({ length: 2 }, () => (context: { messages: { role: string }[] }) => {
      requests.push(getCurrentSystemPrompt(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );
  let turn = 0;
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        // A changed section on the second prompt makes Pi add a section patch to the transcript.
        pi.on("before_agent_start", (event) => {
          turn += 1;
          event.systemPromptOptions.sections.note = `MARK-${turn}`;
          event.systemPromptOptions.sections.other = "MARK-9";
        });
      },
      syspromptRewrite
    ],
    provider: faux.provider,
    model: faux.models[0],
    projectTrusted: true,
    mode: "rpc"
  });

  await session.prompt("first");
  await session.prompt("second");

  expect(requests).toHaveLength(2);
  expect(requests[0]).toContain("<note>\nCHAINED-1\n</note>");
  expect(requests[1]).toContain("<note>\nCHAINED-2\n</note>");
  expect(requests[1]).toContain("<other>\nMARK-9\n</other>");

  const saved = session.sessionManager
    .getBranch()
    .flatMap((entry) =>
      entry.type === "message" && entry.message.role === "system"
        ? [entry.message.sections?.note]
        : []
    );
  expect(saved).toEqual(["<note>\nMARK-1\n</note>", "<note>\nMARK-2\n</note>"]);
  expect(errors).toEqual([]);
});
