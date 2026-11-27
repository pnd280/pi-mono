import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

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

interface HostOptions {
  /** File contents keyed by path relative to the workspace, which holds `agent` and `work`. */
  files?: Record<string, string>;
  projectTrusted?: boolean;
  t3ExtensionPath?: string | undefined;
}

async function host(
  extensions: ExtensionFactory[],
  { files = {}, projectTrusted = true, t3ExtensionPath }: HostOptions = {}
) {
  const workspace = await createSdkWorkspace("pi-t3-skills-test-");
  const { directory, cwd } = workspace;

  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), content);
  }

  vi.stubEnv("T3_PI_MCP_EXTENSION_PATH", t3ExtensionPath);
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
    projectTrusted,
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
  { order: "after this extension", extensions: [t3Skills, t3InputHook] },
  // pi-skills would expand the /skill: token in T3's block before an exact match at its rank.
  { order: "before this extension and pi-skills", extensions: [t3InputHook, t3Skills, skills] }
])(
  "sends T3 skill chips as references without skill blocks when T3's hook loads $order",
  async ({ extensions }) => {
    const fixture = await host(extensions, { t3ExtensionPath: "/t3/pi-t3-mcp-extension.ts" });
    await fixture.session.prompt("Use $review and $review");

    const reference = `[/skill:review](<${fixture.skillPath}>)`;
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

const section = (value: unknown) => JSON.stringify({ "ext.pi-t3-skills": value });
const projectSettings = join("work", CONFIG_DIR_NAME, "settings.json");
const globalFormat = (path: string) => `File: ${path}`;

it.each([
  {
    case: "a trusted current-directory format overrides the global one",
    project: { expansionFormat: "Read {path} for {command}" },
    expected: (path: string) => `Read ${path} for /skill:review`
  },
  {
    case: "an untrusted project format is ignored",
    project: { expansionFormat: "Read {path} for {command}" },
    projectTrusted: false
  }
])("$case", async ({ project, projectTrusted, expected = globalFormat }) => {
  const fixture = await host([t3Skills], {
    t3ExtensionPath: "/t3/pi-t3-mcp-extension.ts",
    files: {
      [join("agent", "settings.json")]: section({ expansionFormat: "File: {path}" }),
      [projectSettings]: section(project)
    },
    ...(projectTrusted === undefined ? {} : { projectTrusted })
  });
  await fixture.session.prompt("Use $review");

  expect(fixture.requests).toHaveLength(1);
  expect(fixture.requests[0]).toContain(JSON.stringify(`Use ${expected(fixture.skillPath)}`));
  expect(fixture.errors).toEqual([]);
});

it("leaves skill chips unchanged outside T3", async () => {
  const fixture = await host([t3Skills]);
  await fixture.session.prompt("Use $review");

  expect(fixture.requests).toHaveLength(1);
  expect(fixture.requests[0]).toContain(JSON.stringify("Use $review"));
  expect(fixture.errors).toEqual([]);
});
