import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory
} from "@earendil-works/pi-ai";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it } from "vite-plus/test";

import skills from "../index.ts";

it("keeps a leading {command} reference from expanding the skill body", async () => {
  const workspace = await createSdkWorkspace("pi-skills-test-");
  const { directory, agentDir } = workspace;
  const skillPath = join(directory, "review.md");
  await writeFile(
    skillPath,
    "---\nname: review\ndescription: Fixture skill\n---\nSECRET SKILL BODY\n"
  );
  await writeFile(
    join(agentDir, "settings.json"),
    JSON.stringify({ "ext.pi-skills": { expansionFormat: "{command} ({path})" } })
  );

  const requests: string[] = [];
  const faux = fauxProvider();
  faux.setResponses(
    Array.from({ length: 2 }, (): FauxResponseFactory => (context) => {
      requests.push(JSON.stringify(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      skills,
      (pi) => {
        pi.on("resources_discover", () => ({ skillPaths: [skillPath] }));
      }
    ],
    provider: faux.provider,
    model: faux.getModel(),
    settings: { enableSkillCommands: true },
    mode: "rpc"
  });

  const reference = ` /skill:review (${skillPath})`;
  await session.prompt("/skill:review");
  await session.prompt(reference.trimStart());

  expect(requests).toHaveLength(2);

  for (const request of requests) {
    expect(request).toContain(JSON.stringify(reference));
    expect(request).not.toContain("SECRET SKILL BODY");
  }

  expect(errors).toEqual([]);
});
