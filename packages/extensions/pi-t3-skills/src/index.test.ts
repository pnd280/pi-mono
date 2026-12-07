import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
  CONFIG_DIR_NAME,
  SessionManager,
  type ExtensionFactory
} from "@earendil-works/pi-coding-agent";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import skills from "pi-skills";
import { expect, it, vi } from "vite-plus/test";

import t3Skills from "../index.ts";
import t3InputHook from "../validation/t3-input-hook.ts";

const section = (value: unknown) => JSON.stringify({ "ext.pi-t3-skills": value });

async function host(extensions: ExtensionFactory[], t3?: { projectTrusted?: boolean }) {
  const workspace = await createSdkWorkspace("pi-t3-skills-test-");
  const { directory, cwd, agentDir } = workspace;

  vi.stubEnv("T3_PI_MCP_EXTENSION_PATH", t3 ? "/t3/pi-t3-mcp-extension.ts" : undefined);

  if (t3?.projectTrusted !== undefined) {
    await writeFile(join(agentDir, "settings.json"), section({ expansionFormat: "File: {path}" }));
    await mkdir(join(cwd, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(
      join(cwd, CONFIG_DIR_NAME, "settings.json"),
      section({ expansionFormat: "Read {path} for {command}" })
    );
  }

  const skillPath = join(directory, "review notes.md");
  await writeFile(
    skillPath,
    "---\nname: review\ndescription: Fixture skill\n---\nSECRET SKILL BODY\nRun /skill:review again.\n"
  );
  const requests: string[] = [];
  const faux = fauxProvider();
  faux.setResponses(
    Array.from({ length: 5 }, () => (context: { messages: unknown[] }) => {
      requests.push(JSON.stringify(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );
  const sessionManager = SessionManager.create(cwd, join(directory, "sessions"));
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      ...extensions,
      (pi) => {
        pi.on("resources_discover", () => ({ skillPaths: [skillPath] }));
      }
    ],
    provider: faux.provider,
    model: faux.getModel(),
    projectTrusted: t3?.projectTrusted ?? true,
    sessionManager,
    mode: "rpc"
  });

  return {
    session,
    errors,
    requests,
    skillPath,
    savedSession: () => readFile(sessionManager.getSessionFile()!, "utf8")
  };
}

it.each([
  {
    case: "T3's hook loads after this extension and the trusted project format applies",
    extensions: [t3Skills, t3InputHook],
    t3: { projectTrusted: true },
    reference: (path: string) => `Read ${path} for /skill:review`
  },
  {
    case: "T3's hook loads before this extension and pi-skills and the untrusted project format is ignored",
    extensions: [t3InputHook, t3Skills, skills],
    t3: { projectTrusted: false },
    reference: (path: string) => `File: ${path}`
  },
  {
    case: "T3's hook loads before this extension and pi-skills and no format is set",
    extensions: [t3InputHook, t3Skills, skills],
    t3: {},
    reference: (path: string) => `[/skill:review](<${path}>)`
  }
])(
  "sends T3 skill chips as formatted references without skill blocks when $case",
  async ({ extensions, t3, reference: format }) => {
    const fixture = await host(extensions, t3);
    await fixture.session.prompt("Use $review and $review");

    const reference = format(fixture.skillPath);
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.requests[0]).toContain(JSON.stringify(`Use ${reference} and ${reference}`));
    const saved = await fixture.savedSession();
    expect(saved).toContain(JSON.stringify(`Use ${reference} and ${reference}`));

    for (const text of [fixture.requests[0], saved]) {
      expect(text).not.toContain("<skill");
      expect(text).not.toContain("SECRET SKILL BODY");
    }

    expect(fixture.errors).toEqual([]);
  }
);

it("leaves skill chips unchanged outside T3", async () => {
  const fixture = await host([t3Skills]);
  await fixture.session.prompt("Use $review");

  expect(fixture.requests).toHaveLength(1);
  expect(fixture.requests[0]).toContain(JSON.stringify("Use $review"));
  expect(fixture.errors).toEqual([]);
});
