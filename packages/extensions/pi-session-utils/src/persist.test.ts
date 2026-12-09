import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { registerSessionCommand } from "./commands.ts";
import { saveActiveBranch } from "./persist.ts";

let directory: string;
let cwd: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pi-session-utils-"));
  cwd = join(directory, "work");
  mkdirSync(cwd);
  vi.stubEnv("PI_CODING_AGENT_DIR", join(directory, "agent"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

function user(text: string) {
  return { role: "user" as const, content: text, timestamp: Date.now() };
}

async function persist(
  sessionManager: () => SessionManager,
  switchSession: (path: string) => Promise<{ cancelled: boolean }>
) {
  const runs: Promise<void>[] = [];
  registerSessionCommand(
    {
      registerCommand: (_name, { handler }) =>
        void runs.push(
          handler("persist", {
            cwd,
            get sessionManager() {
              return sessionManager();
            },
            isIdle: () => true,
            newSession: vi.fn(),
            switchSession,
            ui: { notify: vi.fn() }
          })
        )
    },
    { command: async () => {}, cancel: () => {} }
  );
  expect(runs).toHaveLength(1);
  await Promise.all(runs);
}

function userContent(manager: SessionManager) {
  return manager
    .buildSessionContext()
    .messages.flatMap((message) => (message.role === "user" ? [message.content] : []));
}

it.each(["Renamed", ""])(
  "/sesh persist switches to the active branch with a new header, its parent link, and the current name and labels: %s",
  async (name) => {
    const parentSession = join(directory, "parent.jsonl");
    const source = SessionManager.inMemory(cwd, { parentSession });
    source.appendSessionInfo("Old title");
    const selected = source.appendMessage(user("selected"));
    const labelled = source.appendLabelChange(selected, "Old label");
    source.appendMessage(user("abandoned"));
    source.appendSessionInfo(name);
    source.appendLabelChange(selected, name);
    source.branch(labelled);
    const branch = structuredClone(source.getBranch());
    const entries = structuredClone(source.getEntries());

    let path: string | undefined;

    await persist(
      () => source,
      async (sessionPath) => {
        path = sessionPath;

        return { cancelled: false };
      }
    );

    if (!path) throw new Error("/sesh persist did not switch sessions.");
    const saved = SessionManager.open(path);

    expect(saved.getSessionId()).not.toBe(source.getSessionId());
    expect(saved.getHeader()).toMatchObject({ cwd, parentSession });
    expect(saved.getSessionName()).toBe(name || undefined);
    expect(saved.getLabel(selected)).toBe(name || undefined);
    expect(saved.getEntries().slice(0, branch.length)).toEqual(branch);
    expect(saved.getBranch()[branch.length]?.parentId).toBe(labelled);
    expect(userContent(saved)).toEqual(["selected"]);
    expect(source.getEntries()).toEqual(entries);
    expect(source.getSessionFile()).toBeUndefined();
  }
);

it("leaves already file-backed sessions unchanged", async () => {
  const original = SessionManager.inMemory(cwd);
  original.appendMessage(user("already saved"));
  const path = saveActiveBranch(cwd, original);
  const source = SessionManager.open(path);
  const contents = readFileSync(path, "utf8");
  const files = new Set(readdirSync(source.getSessionDir()));
  const switchSession = vi.fn(async () => ({ cancelled: false }));

  await persist(() => source, switchSession);

  expect(switchSession).not.toHaveBeenCalled();
  expect(source.getSessionFile()).toBe(path);
  expect(readFileSync(path, "utf8")).toBe(contents);
  expect(new Set(readdirSync(source.getSessionDir()))).toEqual(files);
});

it("removes the new file when the switch is cancelled", async () => {
  const source = SessionManager.inMemory(cwd);
  source.appendMessage(user("keep in memory"));
  const existingPath = saveActiveBranch(cwd, source);
  const existingContents = readFileSync(existingPath, "utf8");
  let path: string | undefined;
  const switchSession = vi.fn(async (sessionPath: string) => {
    path = sessionPath;
    expect(existsSync(sessionPath)).toBe(true);

    return { cancelled: true };
  });

  await persist(() => source, switchSession);

  expect(path).toBeDefined();
  expect(existsSync(path!)).toBe(false);
  expect(readFileSync(existingPath, "utf8")).toBe(existingContents);
  expect(userContent(source)).toEqual(["keep in memory"]);
});

it.each(["before", "after"])(
  "keeps the saved file for recovery when switching fails %s replacement",
  async (stage) => {
    const source = SessionManager.inMemory(cwd);
    source.appendMessage(user("recoverable"));
    let current = source;
    let path: string | undefined;

    const failure = await persist(
      () => current,
      async (sessionPath) => {
        path = sessionPath;
        if (stage === "after") current = SessionManager.open(sessionPath);
        throw new Error("switch failed");
      }
    ).catch((error: unknown) => error);

    expect(path).toBeDefined();
    expect(failure).toHaveProperty("message", expect.stringContaining(path!));
    expect(current.getSessionFile()).toBe(stage === "after" ? path : undefined);
    expect(SessionManager.open(path!).buildSessionContext().messages).toEqual([
      expect.objectContaining({ role: "user", content: "recoverable" })
    ]);
  }
);
