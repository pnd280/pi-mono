import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  contentText,
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  getCurrentTools,
  type FauxResponseFactory,
  type Message
} from "@earendil-works/pi-ai";
import {
  createMcpExtension,
  initTheme,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionContext,
  type McpTransportFactory
} from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it } from "vite-plus/test";

import profiles from "../index.ts";

const settles = (read: () => unknown, expected: unknown) =>
  expect.poll(read, { timeout: STEP_TIMEOUT_MS }).toEqual(expected);

const addendum = (prompt: string) => /<addendum>\n([\s\S]*)\n<\/addendum>/u.exec(prompt)?.[1];

function earlierExtension(pi: ExtensionAPI) {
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
  const { directory, cwd, agentDir } = await createSdkWorkspace("pi-profiles-test-");
  await mkdir(join(cwd, ".pi"));
  const sessionDir = join(directory, "sessions");
  const write = (path: string, value: unknown) =>
    writeFile(path, JSON.stringify({ "ext.pi-profiles": value }));
  await write(join(agentDir, "settings.json"), settings);
  for (const [path, text] of Object.entries(prompts)) await writeFile(join(directory, path), text);
  if (projectSettings !== undefined)
    await write(join(cwd, ".pi", "settings.json"), projectSettings);

  return { cwd, agentDir, create: () => SessionManager.create(cwd, sessionDir) };
}

type HostOptions = {
  extensions?: ((pi: ExtensionAPI) => void)[];
  mode?: ExtensionContext["mode"];
  projectTrusted?: boolean;
  sessionManager?: SessionManager;
  flags?: Record<string, string>;
};

async function host(
  fixture: { cwd: string; agentDir: string },
  {
    extensions = [earlierExtension],
    mode = "rpc",
    projectTrusted = false,
    sessionManager,
    flags = {}
  }: HostOptions = {}
) {
  const requests: Request[] = [];
  const userTexts: string[][] = [];
  const faux = fauxProvider({ provider: "faux", models: [{ id: "first", reasoning: true }] });
  faux.setResponses(
    Array.from({ length: 20 }, (): FauxResponseFactory => (context) => {
      requests.push({
        tools: getCurrentTools(context.messages)
          .map(({ name }) => name)
          .sort(),
        append: addendum(getCurrentSystemPrompt(context.messages))
      });
      userTexts.push(userMessageTexts(context.messages));

      return fauxAssistantMessage("done");
    })
  );
  if (mode === "tui") initTheme("dark", false);
  const { session, bind } = await createSdkSession(fixture, {
    extensions: [...extensions, profiles],
    provider: faux.provider,
    model: faux.models[0],
    settings: { defaultTools: [] },
    projectTrusted,
    ...(sessionManager && { sessionManager }),
    tools: "default",
    ui: {}
  });
  for (const [name, value] of Object.entries(flags))
    session.extensionRunner.setFlagValue(name, value);
  await bind(mode);

  return { session, requests, userTexts };
}

async function mcpHost(dirs: Awaited<ReturnType<typeof workspace>>, options: HostOptions = {}) {
  const mcp = fakeMcp();
  const fixture = await host(dirs, { ...options, extensions: [earlierExtension, mcp.extension] });

  return { ...fixture, mcp };
}

const userMessageTexts = (messages: readonly Message[]) =>
  messages.flatMap((message) => (message.role === "user" ? [contentText(message.content)] : []));

const appended = (requests: readonly Request[]) => requests.map(({ append }) => append);

it.each([
  [true, ["PROJECT", "PROJECT-PLAN", "PROJECT"]],
  [false, ["KEEP", "GLOBAL-PLAN", "GLOBAL-PLAN"]]
] as const)(
  "lets only trusted project settings add profiles, replace global profiles by name, and choose the default (trusted: %s)",
  async (projectTrusted, prompts) => {
    const profile = (name: string) => ({
      name,
      description: name,
      appendSystemPrompts: [`${name}.md`]
    });
    const dirs = await workspace(
      { profiles: [profile("plan"), profile("keep")], defaultProfile: "keep" },
      {
        profiles: [profile("plan"), profile("project")],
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

    expect(appended(fixture.requests)).toEqual(prompts.map((prompt) => `EARLIER\n\n${prompt}`));
    if (!projectTrusted) return;

    await fixture.session.prompt("/profile keep");
    await fixture.session.prompt("three");
    expect(fixture.requests.at(-1)?.append).toBe("EARLIER\n\nKEEP");

    await fixture.session.prompt("/profile plan");
    const resumed = await host(dirs, {
      mode: "tui",
      sessionManager: SessionManager.open(fixture.session.sessionManager.getSessionFile()!)
    });
    await resumed.session.prompt("resumed untrusted");

    expect(appended(resumed.requests)).toEqual(["EARLIER"]);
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

it("lets startup --profile and --mcp-presets govern the first run, also after a tree navigation before it, and restores the branch on navigation after that run", async () => {
  const dirs = await workspace(
    {
      profiles: [
        {
          name: "a",
          description: "A",
          appendSystemPrompts: ["a.md"],
          mcpServers: { pa: directServer() }
        },
        {
          name: "b",
          description: "B",
          appendSystemPrompts: ["b.md"],
          mcpServers: { pb: directServer() }
        }
      ],
      mcpPresets: {
        xa: { mcpServers: { sa: directServer() } },
        xb: { mcpServers: { sb: directServer() } }
      }
    },
    undefined,
    { "agent/a.md": "PROMPT-A", "agent/b.md": "PROMPT-B" }
  );
  const first = await mcpHost(dirs, { sessionManager: dirs.create() });
  await first.session.prompt("/profile a");
  await first.session.prompt("/mcp-presets xa");
  await settles(() => first.mcp.registered(first.session), ["mcp__pa__ping", "mcp__sa__ping"]);
  await first.session.prompt("one");
  await first.session.prompt("two");
  const older = first.session.sessionManager
    .getEntries()
    .find((entry) => entry.type === "message" && entry.message.role === "assistant")!.id;

  const resumed = await mcpHost(dirs, {
    sessionManager: SessionManager.open(first.session.sessionManager.getSessionFile()!),
    flags: { profile: "b", "mcp-presets": "xb" }
  });
  const registered = () => resumed.mcp.registered(resumed.session);
  await settles(registered, ["mcp__pb__ping", "mcp__sb__ping"]);
  await resumed.session.navigateTree(older, { summarize: false });
  await resumed.session.prompt("first run");
  await resumed.session.navigateTree(older, { summarize: false });
  await settles(registered, ["mcp__pa__ping", "mcp__sa__ping"]);
  await resumed.session.prompt("after the first run");

  expect(resumed.requests).toEqual([
    { tools: ["mcp__pb__ping", "mcp__sb__ping"], append: "EARLIER\n\nPROMPT-B" },
    { tools: ["mcp__pa__ping", "mcp__sa__ping"], append: "EARLIER\n\nPROMPT-A" }
  ]);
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
  await fixture.session.prompt("/mcp-presets leaky");
  await fixture.session.prompt("/mcp-presets ok");
  await settles(registered, ["mcp__ok__ping"]);
  await fixture.session.prompt("one");
  expect(mcpTools(fixture.requests)).toEqual([["mcp__ok__ping"]]);
  expect(fixture.mcp.events).toEqual(["connect ok"]);

  await fixture.session.prompt("/profile safe");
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

it("tells the model about a profile switch in the next run only, after its prompt", async () => {
  const dirs = await workspace({
    profiles: [
      { name: "one", description: "First profile" },
      { name: "two", description: "Second profile" }
    ]
  });
  const fixture = await host(dirs);

  await fixture.session.prompt("/profile one");
  await fixture.session.prompt("a");
  await fixture.session.prompt("/profile two");
  await fixture.session.prompt("b");
  await fixture.session.prompt("c");
  await fixture.session.prompt("/profile one");
  await fixture.session.prompt("/profile two");
  await fixture.session.prompt("d");

  const notice =
    "The active profile switched from one to two (Second profile). The user did not send this message.";
  expect(fixture.userTexts).toEqual([
    ["a"],
    ["a", "b", notice],
    ["a", "b", notice, "c"],
    ["a", "b", notice, "c", "d"]
  ]);
});

it("lets an MCP preset server replace a profile server whose name differs only in - and _ until the preset is turned off, and keeps a clashing preset off", async () => {
  const server = (tool: string) => ({ command: MCP_COMMAND, args: [tool], exposure: "direct" });
  const dirs = await workspace({
    profiles: [{ name: "p", description: "P", mcpServers: { "my-db": server("profile_query") } }],
    mcpPresets: {
      db: { mcpServers: { my_db: server("preset_query") } },
      a: { mcpServers: { "x-y": server("a_tool") } },
      b: { mcpServers: { x_y: server("b_tool") } }
    }
  });
  const fixture = await mcpHost(dirs);

  const turn = async (commands: string[], tools: string[]) => {
    for (const command of commands) await fixture.session.prompt(command);
    await settles(() => fixture.mcp.registered(fixture.session), tools);
    await fixture.session.prompt("run");
  };

  await turn(["/profile p"], ["mcp__my_db__profile_query"]);
  await turn(["/mcp-presets db"], ["mcp__my_db__preset_query"]);
  await turn(["/mcp-presets db"], ["mcp__my_db__profile_query"]);
  await turn(
    ["/mcp-presets a", "/mcp-presets b"],
    ["mcp__my_db__profile_query", "mcp__x_y__a_tool"]
  );
  await turn(["/mcp-presets a"], ["mcp__my_db__profile_query"]);

  expect(mcpTools(fixture.requests)).toEqual([
    ["mcp__my_db__profile_query"],
    ["mcp__my_db__preset_query"],
    ["mcp__my_db__profile_query"],
    ["mcp__my_db__profile_query", "mcp__x_y__a_tool"],
    ["mcp__my_db__profile_query"]
  ]);
});
