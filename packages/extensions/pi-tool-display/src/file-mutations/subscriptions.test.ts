import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { isolateEnvironment } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { offlineSession, reloadDefaultTools } from "../host/test-fixture.ts";
import { observeFileMutations, type FileMutation, type MutationObserver } from "./index.ts";

async function setup(prefix: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const manager = SessionManager.inMemory(directory);
  const subscriptions: ReturnType<typeof observeFileMutations>[] = [];
  let session: AgentSession | undefined;
  onTestFinished(async () => {
    subscriptions.forEach((subscription) => subscription.dispose());
    session?.dispose();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });
  const recorder = (results: FileMutation[]) => () => ({
    maxSourceBytes: 1024,
    completed: (value: FileMutation) => {
      results.push(value);
    }
  });

  return {
    directory,
    recorder,
    eligible: (candidate: AgentSession) => candidate.sessionManager === manager,
    subscribe: (observer: MutationObserver) => {
      const subscription = observeFileMutations(observer);
      subscriptions.push(subscription);

      return subscription;
    },
    start: async () => {
      isolateEnvironment(directory);
      vi.stubEnv("PI_CODING_AGENT_DIR", directory);
      const current = (session = (
        await offlineSession({ cwd: directory, agentDir: directory, sessionManager: manager })
      ).session);

      return {
        session: current,
        write: (content: string) => {
          const tool = current.agent.state.tools.find((tool) => tool.name === "write");
          if (!tool) throw new Error("Missing write");

          return tool.execute(content, { path: "file", content });
        }
      };
    }
  };
}

const after = (changes: FileMutation[]) => changes.map((change) => change.after);
const readySources = (...texts: string[]) => texts.map((text) => ({ status: "ready", text }));

it.each([0, 1])(
  "keeps surviving subscriptions observed through default-tool reloads and restores writes after subscriber %s is removed last",
  async (last) => {
    const { directory, recorder, eligible, subscribe, start } = await setup(
      "tool-display-mutation-subscriptions-"
    );
    const changes: FileMutation[][] = [[], []];
    const broken = subscribe({
      eligible: () => {
        throw new Error("observer eligibility");
      },
      begin: () => undefined
    });
    const observers = changes.map((results) => subscribe({ eligible, begin: recorder(results) }));
    const repeatedChanges: FileMutation[] = [];
    const repeatedObserver: MutationObserver = { eligible, begin: recorder(repeatedChanges) };
    const firstRepeated = subscribe(repeatedObserver);
    const secondRepeated = subscribe(repeatedObserver);
    const { session, write } = await start();

    await write("first\n");
    expect(repeatedChanges).toHaveLength(2);

    await reloadDefaultTools(session, directory);

    firstRepeated.dispose();
    await write("repeated\n");
    expect(repeatedChanges).toHaveLength(3);
    const expected = readySources("first\n", "repeated\n");
    expect(changes.map(after)).toEqual([expected, expected]);
    broken.dispose();
    observers[1 - last]!.dispose();
    await write("second\n");
    expect(after(changes[last]!)).toEqual([...expected, ...readySources("second\n")]);
    expect(changes[1 - last]).toHaveLength(2);
    secondRepeated.dispose();
    observers[last]!.dispose();
    await write("unobserved\n");
    expect(changes[last]).toHaveLength(3);
  }
);

it("deactivates subscriptions disposed by another callback during dispatch", async () => {
  const { recorder, eligible, subscribe, start } = await setup("tool-display-mutation-disposal-");
  let retireMutation: (() => void) | undefined;
  let retireStarted: (() => void) | undefined;
  const changes: FileMutation[] = [];
  subscribe({
    eligible,
    begin() {
      const retire = retireMutation;
      retireMutation = undefined;
      retire?.();

      return {
        ...recorder(changes)(),
        started: () => {
          const retire = retireStarted;
          retireStarted = undefined;
          retire?.();
        }
      };
    }
  });
  const retiredBegin = vi.fn(() => ({ maxSourceBytes: 1024, completed: vi.fn() }));
  const retiredMutation = subscribe({ eligible, begin: retiredBegin });
  const capturedSink = { maxSourceBytes: 1024, started: vi.fn(), completed: vi.fn() };
  const capturedMutation = subscribe({ eligible, begin: () => capturedSink });
  const { write } = await start();
  retireMutation = () => retiredMutation.dispose();
  retireStarted = () => capturedMutation.dispose();
  await write("written\n");
  expect(retiredBegin.mock.calls.length).toBe(0);
  expect(capturedSink.started).not.toHaveBeenCalled();
  expect(capturedSink.completed).not.toHaveBeenCalled();
  expect(after(changes)).toEqual(readySources("written\n"));
});
