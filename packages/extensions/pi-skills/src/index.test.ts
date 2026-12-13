import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
  CONFIG_DIR_NAME,
  SessionManager,
  type ExtensionFactory
} from "@earendil-works/pi-coding-agent";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it, vi } from "vite-plus/test";

import skills from "../index.ts";
import t3InputHook from "../validation/t3-input-hook.ts";

const settings = (expansionFormat: string) =>
  JSON.stringify({ "ext.pi-skills": { expansionFormat } });

async function host(
  extensions: ExtensionFactory[],
  options: { t3: boolean; projectTrusted: boolean; projectFormat?: string; globalFormat: string }
) {
  const workspace = await createSdkWorkspace("pi-skills-test-");
  const { directory, cwd, agentDir } = workspace;

  vi.stubEnv("T3_PI_MCP_EXTENSION_PATH", options.t3 ? "/t3/pi-t3-mcp-extension.ts" : undefined);

  await writeFile(join(agentDir, "settings.json"), settings(options.globalFormat));

  if (options.projectFormat !== undefined) {
    await mkdir(join(cwd, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(join(cwd, CONFIG_DIR_NAME, "settings.json"), settings(options.projectFormat));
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
    settings: { enableSkillCommands: true },
    projectTrusted: options.projectTrusted,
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

it("keeps a leading {command} reference from expanding the skill body", async () => {
  const fixture = await host([skills], {
    t3: false,
    projectTrusted: true,
    globalFormat: "{command} ({path})"
  });

  const reference = ` /skill:review (${fixture.skillPath})`;
  await fixture.session.prompt("/skill:review");
  await fixture.session.prompt(reference.trimStart());

  expect(fixture.requests).toHaveLength(2);

  for (const request of fixture.requests) {
    expect(request).toContain(JSON.stringify(reference));
    expect(request).not.toContain("SECRET SKILL BODY");
  }

  expect(fixture.errors).toEqual([]);
});

it.each([
  {
    case: "T3's hook loads after this extension and the trusted project format applies",
    extensions: [skills, t3InputHook],
    projectTrusted: true,
    reference: (path: string) => `Read ${path} for /skill:review`,
    userText: '\n\n<skill name="notes" location="mine">\nMY OWN NOTES\n</skill>'
  },
  {
    case: "T3's hook loads before this extension and the untrusted project format is ignored",
    extensions: [t3InputHook, skills],
    projectTrusted: false,
    reference: (path: string) => `File: ${path}`,
    userText: ""
  }
])(
  "sends T3 skill chips as formatted references without T3's skill blocks when $case",
  async ({ extensions, projectTrusted, reference: format, userText }) => {
    const fixture = await host(extensions, {
      t3: true,
      projectTrusted,
      globalFormat: "File: {path}",
      projectFormat: "Read {path} for {command}"
    });
    await fixture.session.prompt(`Use $review and $review${userText}`);

    const reference = format(fixture.skillPath);
    const expected = JSON.stringify(`Use ${reference} and ${reference}${userText}`);
    expect(fixture.requests).toHaveLength(1);
    const saved = await fixture.savedSession();

    for (const text of [fixture.requests[0] ?? "", saved]) {
      expect(text).toContain(expected);
      expect(text.split("<skill")).toHaveLength(userText ? 2 : 1);
      expect(text).not.toContain("SECRET SKILL BODY");
    }

    expect(fixture.errors).toEqual([]);
  }
);
