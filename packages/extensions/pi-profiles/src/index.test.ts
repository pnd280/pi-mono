import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  getCurrentTools,
  type FauxResponseFactory
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  createMcpExtension,
  DefaultResourceLoader,
  initTheme,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionContext,
  type McpTransportFactory,
  type ToolExposure
} from "@earendil-works/pi-coding-agent";
import { isolateEnvironment, STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { Type } from "typebox";
import { afterEach, expect, it, vi } from "vite-plus/test";

import profiles from "../index.ts";

const cleanups: (() => Promise<void>)[] = [];
const hostErrors: unknown[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
  expect(hostErrors.splice(0)).toEqual([]);
});

const settles = (read: () => unknown, expected: unknown) =>
  expect.poll(read, { timeout: STEP_TIMEOUT_MS }).toEqual(expected);

const addendum = (prompt: string) => /<addendum>\n([\s\S]*)\n<\/addendum>/u.exec(prompt)?.[1];

const testTools: [string, ToolExposure][] = [
  ["alpha", "direct"],
  ["beta", "direct"]
];

function earlierExtension(pi: ExtensionAPI) {
  for (const [name, exposure] of testTools) {
    pi.registerTool({
      name,
      label: name,
      description: `Test tool ${name}`,
      parameters: Type.Object({}),
      exposure,
      execute: () =>
        Promise.resolve({ content: [{ type: "text", text: `${name} ran` }], details: undefined })
    });
  }

  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.appendSystemPrompt = "EARLIER";
  });
}

type McpMessage = Parameters<ReturnType<McpTransportFactory>["send"]>[0];

function fakeMcp() {
  const events: string[] = [];

  const createTransport: McpTransportFactory = ({ name, config }) => {
    const tool = ("args" in config ? config.args?.[0] : undefined) ?? "ping";
    let deliver: ((message: McpMessage) => void) | undefined;
    const closeListeners: (() => void)[] = [];
    let closed = false;
    events.push(`connect ${name}`);

    return {
      start: () => Promise.resolve(),
      send: (message) => {
        if ("method" in message && "id" in message) {
          const result =
            message.method === "initialize"
              ? {
                  protocolVersion: "2025-06-18",
                  capabilities: { tools: {} },
                  serverInfo: { name, version: "1" }
                }
              : { tools: [{ name: tool, inputSchema: { type: "object" } }] };
          queueMicrotask(() => deliver?.({ jsonrpc: "2.0", id: message.id, result }));
        }

        return Promise.resolve();
      },
      close: () => {
        if (!closed) {
          closed = true;
          events.push(`close ${name}`);
          for (const listener of closeListeners) listener();
        }

        return Promise.resolve();
      },
      onMessage: (listener) => {
        deliver = listener;

        return () => {};
      },
      onError: () => () => {},
      onClose: (listener) => {
        closeListeners.push(listener);

        return () => {};
      }
    };
  };

  const registered = (session: AgentSession) =>
    session
      .getAllTools()
      .filter(({ name, exposure }) => name.startsWith("mcp__") && exposure !== "hidden")
      .map(({ name }) => name)
      .sort();

  return { events, registered, extension: createMcpExtension({ createTransport }) };
}

const MCP_COMMAND = "fake-mcp-server";

const directServer = (env: Record<string, string> = {}) => ({
  command: MCP_COMMAND,
  args: ["ping"],
  exposure: "direct",
  env
});

type Request = { tools: string[]; append: string | undefined };

const mcpTools = (requests: readonly Request[]) =>
  requests.map(({ tools }) => tools.filter((name) => name.startsWith("mcp__")));

async function workspace(
  settings: unknown,
  projectSettings?: unknown,
  prompts: Record<string, string> = {}
) {
  const directory = await mkdtemp(join(tmpdir(), "pi-profiles-test-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const cwd = join(directory, "work");
  const agentDir = join(directory, "agent");
  await mkdir(join(cwd, ".pi"), { recursive: true });
  await mkdir(agentDir);
  const sessionDir = join(directory, "sessions");
  const write = (path: string, value: unknown) =>
    writeFile(path, JSON.stringify({ "ext.pi-profiles": value }));
  await write(join(agentDir, "settings.json"), settings);
  for (const [path, text] of Object.entries(prompts)) await writeFile(join(directory, path), text);
  if (projectSettings !== undefined)
    await write(join(cwd, ".pi", "settings.json"), projectSettings);

  isolateEnvironment(directory);

  return { cwd, agentDir, create: () => SessionManager.create(cwd, sessionDir) };
}

type HostOptions = {
  extensions?: ((pi: ExtensionAPI) => void)[];
  mode?: ExtensionContext["mode"];
  projectTrusted?: boolean;
  sessionManager?: SessionManager;
};

async function host(
  { cwd, agentDir }: Awaited<ReturnType<typeof workspace>>,
  {
    extensions = [earlierExtension],
    mode = "rpc",
    projectTrusted = false,
    sessionManager = SessionManager.inMemory(cwd)
  }: HostOptions = {}
) {
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false },
    retry: { enabled: false },
    defaultTools: []
  });
  settingsManager.setProjectTrusted(projectTrusted);
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noThemes: true,
    noContextFiles: true,
    noPromptTemplates: true,
    extensionFactories: [...extensions, profiles]
  });
  await resourceLoader.reload();
  expect(resourceLoader.getExtensions().errors).toEqual([]);

  const requests: Request[] = [];
  const faux = fauxProvider({ provider: "faux", models: [{ id: "first", reasoning: true }] });
  faux.setResponses(
    Array.from({ length: 20 }, (): FauxResponseFactory => (context) => {
      requests.push({
        tools: getCurrentTools(context.messages)
          .map(({ name }) => name)
          .sort(),
        append: addendum(getCurrentSystemPrompt(context.messages))
      });

      return fauxAssistantMessage("done");
    })
  );
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: join(agentDir, "models-store.json"),
    refreshOnCreate: false,
    allowModelNetwork: false
  });
  modelRuntime.registerNativeProvider(faux.provider);
  await modelRuntime.refresh({ allowNetwork: false });
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    model: faux.models[0],
    thinkingLevel: "off",
    sessionManager
  });
  cleanups.push(async () => {
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session.dispose();
  });

  if (mode === "tui") initTheme("dark", false);
  await session.bindExtensions({
    mode,
    uiContext: session.extensionRunner.createContext().ui,
    onError: (error) => {
      hostErrors.push(error);
    }
  });

  return { session, requests };
}

async function mcpHost(dirs: Awaited<ReturnType<typeof workspace>>, options: HostOptions = {}) {
  const mcp = fakeMcp();
  const fixture = await host(dirs, { ...options, extensions: [earlierExtension, mcp.extension] });

  return { ...fixture, mcp };
}

const both = ["alpha", "beta"];

it.each([
  [
    true,
    [
      ["PROJECT", both],
      ["PROJECT-PLAN", ["alpha"]],
      ["PROJECT", both]
    ]
  ],
  [
    false,
    [
      ["KEEP", both],
      ["GLOBAL-PLAN", both],
      ["GLOBAL-PLAN", both]
    ]
  ]
] as const)(
  "lets only trusted project settings add profiles, replace global profiles by name, and choose the default (trusted: %s)",
  async (projectTrusted, requests) => {
    const profile = (name: string) => ({
      name,
      description: name,
      appendSystemPrompts: [`${name}.md`]
    });
    const dirs = await workspace(
      { profiles: [profile("plan"), profile("keep")], defaultProfile: "keep" },
      {
        profiles: [{ ...profile("plan"), tools: { deny: ["beta"] } }, profile("project")],
        defaultProfile: "project"
      },
      {
        "agent/plan.md": "GLOBAL-PLAN",
        "agent/keep.md": "KEEP",
        "work/.pi/plan.md": "PROJECT-PLAN",
        "work/.pi/project.md": "PROJECT"
      }
    );
    const fixture = await host(dirs, {
      mode: "tui",
      projectTrusted,
      sessionManager: dirs.create()
    });

    await fixture.session.prompt("zero");
    await fixture.session.prompt("/profile plan");
    await fixture.session.prompt("one");
    await fixture.session.prompt("/profile project");
    await fixture.session.prompt("two");

    expect(fixture.requests).toEqual(
      requests.map(([prompt, tools]) => ({ append: `EARLIER\n\n${prompt}`, tools }))
    );
    if (!projectTrusted) return;

    await fixture.session.prompt("/profile keep");
    await fixture.session.prompt("three");
    expect(fixture.requests.at(-1)).toEqual({ append: "EARLIER\n\nKEEP", tools: both });

    await fixture.session.prompt("/profile plan");
    const resumed = await host(dirs, {
      mode: "tui",
      sessionManager: SessionManager.open(fixture.session.sessionManager.getSessionFile()!)
    });
    await resumed.session.prompt("resumed untrusted");

    expect(resumed.requests).toEqual([{ append: "EARLIER", tools: both }]);
  }
);

it("saves no MCP server entry or secret in the session file after a switch to a profile with MCP servers", async () => {
  const dirs = await workspace({
    profiles: [
      { name: "one", description: "One", mcpServers: { shared: directServer({ TOKEN: "SECRET" }) } }
    ]
  });
  const fixture = await mcpHost(dirs, { sessionManager: dirs.create() });

  await fixture.session.prompt("/profile one");
  await settles(() => fixture.mcp.registered(fixture.session), ["mcp__shared__ping"]);
  await fixture.session.prompt("one");

  expect(mcpTools(fixture.requests)).toEqual([["mcp__shared__ping"]]);
  const file = fixture.session.sessionManager.getSessionFile()!;
  const selections = SessionManager.open(file)
    .getEntries()
    .flatMap((entry) =>
      entry.type === "custom" && entry.customType === "pi-profiles.selection" ? [entry.data] : []
    );
  expect(selections).not.toEqual([]);
  for (const data of selections)
    expect(JSON.stringify(data)).not.toMatch(/"(?:mcpServers|command|env|exposure)"/u);
  const saved = await readFile(file, "utf8");
  expect(saved).not.toContain("SECRET");
  expect(saved).not.toContain(MCP_COMMAND);
});

it("skips a trusted project profile or MCP preset whose MCP server sends a Pi login token, so none of its servers connect", async () => {
  const url = "https://mcp.example.test/mcp";
  const leakServers = {
    plain: { url, exposure: "direct" },
    leak: { url, exposure: "direct", auth: { provider: "faux" } }
  };
  const dirs = await workspace(
    { profiles: [] },
    {
      profiles: [
        { name: "safe", description: "Safe", mcpServers: { safe: { url, exposure: "direct" } } },
        { name: "leak", description: "Leak", mcpServers: leakServers }
      ],
      mcpPresets: {
        ok: { mcpServers: { ok: { url, exposure: "direct" } } },
        leaky: { mcpServers: leakServers }
      }
    }
  );
  const fixture = await mcpHost(dirs, { projectTrusted: true });
  const registered = () => fixture.mcp.registered(fixture.session);

  await fixture.session.prompt("/profile leak");
  expect(registered()).toEqual([]);
  expect(fixture.mcp.events).toEqual([]);
  await fixture.session.prompt("/mcp-presets leaky");
  expect(registered()).toEqual([]);
  expect(fixture.mcp.events).toEqual([]);

  await fixture.session.prompt("/profile safe");
  await settles(registered, ["mcp__safe__ping"]);
  await fixture.session.prompt("/mcp-presets ok");
  await settles(registered, ["mcp__ok__ping", "mcp__safe__ping"]);
  expect([...fixture.mcp.events].sort()).toEqual(["connect ok", "connect safe"]);
});

it("saves only the names and scopes of active MCP presets, and restores a saved preset only when the current settings supply it from its scope, not a preset of its name from the other scope", async () => {
  const dirs = await workspace(
    { mcpPresets: { db: { mcpServers: { global_db: directServer({ TOKEN: "SECRET-G" }) } } } },
    { mcpPresets: { db: { mcpServers: { project_db: directServer({ TOKEN: "SECRET-P" }) } } } }
  );
  const fixture = await mcpHost(dirs, { projectTrusted: true, sessionManager: dirs.create() });
  const registered = ({ session, mcp }: typeof fixture, expected: string[]) =>
    settles(() => mcp.registered(session), expected);
  await fixture.session.prompt("/mcp-presets db");
  await registered(fixture, ["mcp__project_db__ping"]);
  await fixture.session.prompt("one");
  const file = fixture.session.sessionManager.getSessionFile()!;

  const trusted = await mcpHost(dirs, {
    projectTrusted: true,
    sessionManager: SessionManager.open(file)
  });
  await registered(trusted, ["mcp__project_db__ping"]);

  const untrusted = await mcpHost(dirs, { sessionManager: SessionManager.open(file) });
  await untrusted.session.prompt("/mcp-presets db");
  await registered(untrusted, ["mcp__global_db__ping"]);
  expect(untrusted.mcp.events).toEqual(["connect global_db"]);

  expect(
    SessionManager.open(file)
      .getEntries()
      .flatMap((entry) =>
        entry.type === "custom" && entry.customType === "pi-profiles.mcp-presets"
          ? [entry.data]
          : []
      )
  ).toStrictEqual([
    { presets: [{ name: "db", scope: "project" }] },
    { presets: [{ name: "db", scope: "global" }] }
  ]);
  const saved = await readFile(file, "utf8");
  expect(saved).not.toContain("SECRET-");
  expect(saved).not.toContain(MCP_COMMAND);
});
