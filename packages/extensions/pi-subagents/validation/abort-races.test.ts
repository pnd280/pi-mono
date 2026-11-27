import type { ChildProcess } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import {
  contentText,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseStep,
  type TranscriptContext
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  initTheme,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  ToolExecutionComponent,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionFactory,
  type ExtensionUIContext,
  type KeybindingsManager,
  type Theme
} from "@earendil-works/pi-coding-agent";
import {
  getKeybindings,
  TuiMainScreen,
  type Component,
  type Terminal,
  type TUI
} from "@earendil-works/pi-tui";
import { hasUnsafeTerminalControls } from "@pi-mono/libs/tui/terminal-text";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { hasErrorCode } from "@pi-mono/utils/errors";
import { expect, test as caseTest, vi } from "vite-plus/test";
import { z } from "zod";

import { ResultSource, type ResultEvent } from "../src/background-result.ts";
import type * as Platform from "../src/child/platform.ts";
import { ChildRun } from "../src/child/run.ts";
import {
  DEPTH_ENV,
  JOB_RESULT_MESSAGE,
  OPEN_EVENT,
  RESULT_MESSAGE,
  TASK_ID_ENV
} from "../src/constants.ts";
import type { ChildMessage } from "../src/coordination/protocol.ts";
import { detailsSchema, jobDetailsSchema } from "../src/details.ts";
import { WriterLease } from "../src/history/lease.ts";
import { branchTo } from "../src/history/sessions.ts";
import subagents from "../src/index.ts";
import { Jobs } from "../src/jobs/registry.ts";
import { taskHistory, taskRecordSchema, type TaskRecord } from "../src/tasks/records.ts";
import { bounded, release as releaseBarrier } from "./fixture.ts";
import { killFixtureProcesses, processStat, remainingProcesses } from "./processes.ts";
import { CONTROL_TEXT, FIXTURE_MODEL, JOB_COMMANDS } from "./provider.ts";
import { createFixtureWorkspace, fixtureLaunch } from "./workspace.ts";

const test = caseTest.skipIf(process.platform !== "linux");
const WAIT_MS = STEP_TIMEOUT_MS;

/**
 * A test sets `hold` to run each forced stop of a live process through it; unset, the stop runs as is. `stop` runs the real stop, or the stop of the remaining group once the process has exited.
 */
const stops = vi.hoisted(() => ({
  hold: undefined as ((child: ChildProcess, stop: () => Promise<void>) => Promise<void>) | undefined
}));

vi.mock("../src/child/platform.ts", async (importOriginal) => {
  const platform = await importOriginal<typeof Platform>();

  return {
    ...platform,
    forceStop: (...args: Parameters<typeof platform.forceStop>) => {
      const [child, onError] = args;

      return stops.hold
        ? stops.hold(child, async () =>
            platform.isAlive(child)
              ? platform.forceStop(...args)
              : platform.stopRemainingGroup(child, onError)
          )
        : platform.forceStop(...args);
    }
  };
});

function groupAlive(group: number): boolean {
  try {
    process.kill(-group, 0);

    return true;
  } catch (error) {
    if (hasErrorCode(error, "ESRCH")) return false;
    throw error;
  }
}

function savedResults(session: AgentSession) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "custom_message" && entry.customType === RESULT_MESSAGE ? [entry] : []
    );
}

function abortResults(session: AgentSession) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "message" &&
      entry.message.role === "toolResult" &&
      entry.message.toolName === "subagent_abort"
        ? [entry.message]
        : []
    );
}

function completionCount(context: TranscriptContext): number {
  return context.messages.filter(
    (message) =>
      message.role === "user" &&
      /<summary>Background task (completed|failed|cancelled):/.test(contentText(message.content))
  ).length;
}

function launchCall(prompt: string) {
  return fauxAssistantMessage(
    fauxToolCall("subagent", {
      description: "Abort race fixture",
      prompt,
      model: FIXTURE_MODEL,
      background: true
    }),
    { stopReason: "toolUse" }
  );
}

type SDKFixture = {
  /** The fixture workspace, whose `work` directory holds the barrier files. */
  directory: string;
  session: AgentSession;
  /** The first child run of the supervisor. */
  started: Promise<ChildRun>;
  requests: TranscriptContext[];
  queue(...responses: FauxResponseStep[]): void;
  /** Drop the coordination messages from direct children that `drop` matches. */
  intercept(drop: (message: ChildMessage) => boolean): void;
  /** The supervisor's task records from `/subagents list`. */
  records(): Promise<TaskRecord[]>;
  /** The notifications that the supervisor showed. */
  notes: readonly string[];
  /** The signal of each selection dialog that the supervisor showed. A selection stays open until its signal aborts. */
  selections: readonly AbortSignal[];
};

/**
 * Without `tui`, the supervisor binds in RPC mode. With it, it binds in TUI mode with `tui`'s dialogs and custom UI. Jobs are on with `tui` unless `jobs` says otherwise.
 */
async function fixture(
  body: (host: SDKFixture) => Promise<void>,
  release: () => void,
  afterSubagents?: ExtensionFactory,
  tui?: Pick<ExtensionUIContext, "select" | "custom">,
  jobs = tui !== undefined
): Promise<void> {
  const directory = await createFixtureWorkspace({
    settings: { "ext.pi-subagents": { maxConcurrent: 2, maxDepth: 2, jobs } }
  });
  let session: AgentSession | undefined;

  try {
    const launch = await fixtureLaunch(directory);
    // Children inherit this environment, so it holds only the launch's names.
    for (const name of Object.keys(process.env)) vi.stubEnv(name, undefined);
    for (const [name, value] of Object.entries(launch.options.env)) vi.stubEnv(name, value);
    vi.stubEnv(DEPTH_ENV, undefined);
    vi.stubEnv(TASK_ID_ENV, undefined);
    const invocation = { command: launch.command, args: [launch.args[0]!] };
    const started = Promise.withResolvers<ChildRun>();
    let drop: ((message: ChildMessage) => boolean) | undefined;
    // The spy calls the real method with each run as its receiver.
    // oxlint-disable-next-line typescript/unbound-method
    const listen = ChildRun.prototype.listen;
    vi.spyOn(ChildRun.prototype, "listen").mockImplementation(function (this: ChildRun, listener) {
      started.resolve(this);

      return listen.call(this, (message) => {
        if (!drop?.(message)) listener(message);
      });
    });
    const cwd = launch.options.cwd;
    const agentDir = join(directory, "agent");
    const settingsManager = SettingsManager.inMemory(
      { compaction: { enabled: false }, retry: { enabled: false } },
      { projectTrusted: true }
    );
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noThemes: true,
      noContextFiles: true,
      noPromptTemplates: true,
      extensionFactories: [
        (pi) => subagents(pi, { invocation }),
        ...(afterSubagents ? [afterSubagents] : [])
      ]
    });
    await resourceLoader.reload();
    expect(resourceLoader.getExtensions().errors).toEqual([]);
    const faux = fauxProvider({ provider: "abort-races", models: [{ id: "offline" }] });
    const modelRuntime = await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: null,
      modelsStorePath: join(agentDir, "models-store.json"),
      refreshOnCreate: false,
      allowModelNetwork: false
    });
    modelRuntime.registerNativeProvider(faux.provider);
    initTheme();
    ({ session } = await createAgentSession({
      cwd,
      agentDir,
      settingsManager,
      resourceLoader,
      modelRuntime,
      model: faux.getModel(),
      thinkingLevel: "off",
      sessionManager: SessionManager.inMemory(cwd),
      noTools: "builtin"
    }));
    const errors: unknown[] = [];
    const notes: string[] = [];
    const selections: AbortSignal[] = [];
    const runner = session.extensionRunner;
    await session.bindExtensions({
      mode: tui ? "tui" : "rpc",
      uiContext: {
        ...runner.createContext().ui,
        notify: (message) => notes.push(message),
        select: (_title, _options, options) => {
          // A forwarded child dialog always carries its run's signal.
          const signal = options!.signal!;
          selections.push(signal);

          return new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve(undefined), { once: true });
          });
        },
        ...tui
      },
      onError: (error) => errors.push(error)
    });
    const requests: TranscriptContext[] = [];
    await body({
      directory,
      session,
      started: started.promise,
      requests,
      notes,
      selections,
      intercept(next) {
        drop = next;
      },
      async records() {
        await runner.getCommand("subagents")!.handler("list", runner.createCommandContext());

        return z.object({ tasks: z.array(taskRecordSchema) }).parse(JSON.parse(notes.at(-1)!))
          .tasks;
      },
      queue(...responses) {
        faux.appendResponses(
          responses.map((response) => async (context, options, state, model) => {
            requests.push(structuredClone(context));

            return typeof response === "function"
              ? response(context, options, state, model)
              : response;
          })
        );
      }
    });
    expect(errors).toEqual([]);
  } finally {
    release();

    try {
      if (session) {
        await bounded(session.abort(), "SDK abort during cleanup");
        await bounded(
          session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }),
          "SDK shutdown"
        );
      }
    } finally {
      try {
        session?.dispose();
      } finally {
        try {
          const leaked = await remainingProcesses(directory);
          await killFixtureProcesses(directory);
          expect(leaked).toEqual([]);
        } finally {
          try {
            await rm(directory, { recursive: true, force: true });
          } finally {
            vi.restoreAllMocks();
            vi.unstubAllEnvs();
          }
        }
      }
    }
  }
}

/** Hold each completion at the result seam, so that its release reaches delivery synchronously. */
function holdCompletions() {
  const reached = Promise.withResolvers<Extract<ResultEvent, { kind: "result" }>>();
  const held: (() => void)[] = [];
  let open = false;
  // The wrapper forwards each listener to its original result source.
  // oxlint-disable-next-line typescript/unbound-method
  const subscribe = ResultSource.prototype.subscribe;
  vi.spyOn(ResultSource.prototype, "subscribe").mockImplementation(function (
    this: ResultSource,
    listener
  ) {
    return subscribe.call(this, (event) => {
      if (event.kind !== "result" || open) return listener(event);
      held.push(() => listener(event));
      reached.resolve(event);
    });
  });

  return {
    reached: reached.promise,
    release() {
      open = true;
      for (const deliver of held.splice(0)) deliver();
    }
  };
}

// S1/S8: each row cuts a different handoff between completion, agent_end, and abort.
test.each(["release then abort", "abort after end", "release after aborted end"])(
  "retains one background result across %s",
  async (order) => {
    const completion = holdCompletions();
    const ended = Promise.withResolvers<void>();
    const leaveEnd = Promise.withResolvers<void>();
    let session: AgentSession;
    let aborting: Promise<void> | undefined;
    let firstEnd = true;

    const afterSubagents: ExtensionFactory = (pi) => {
      pi.on("agent_end", async (_event, ctx) => {
        if (!firstEnd) return;

        firstEnd = false;
        if (order === "abort after end") aborting = session.abort();

        if (order === "release after aborted end") {
          expect(ctx.signal?.aborted).toBe(true);
          ended.resolve();
          await bounded(leaveEnd.promise, "release after aborted end");
        }
      });
    };

    await fixture(
      async (host) => {
        session = host.session;
        const consumed = Promise.withResolvers<void>();
        host.queue(
          launchCall("finite"),
          fauxAssistantMessage("Waiting for the child"),
          (context) => {
            expect(completionCount(context)).toBe(1);
            expect(contentText(context.messages.at(-1)!.content)).toContain("Fixture reply");
            consumed.resolve();

            return fauxAssistantMessage("Completion consumed");
          }
        );
        const prompt = session.prompt("Start the finite background task");
        const event = await bounded(completion.reached, "real child completion");
        expect(detailsSchema.parse(event.message.details).state).toBe("completed");
        expect(session.isIdle).toBe(false);

        if (order === "release then abort") {
          completion.release();
          aborting = session.abort();
        } else if (order === "abort after end") completion.release();
        else {
          aborting = session.abort();
          await bounded(ended.promise, "aborted Delivery.end return");
          completion.release();
          leaveEnd.resolve();
        }

        await bounded(consumed.promise, "automatic result consumption without a prompt");
        await bounded(prompt, "initial prompt");
        if (aborting) await bounded(aborting, "turn abort");
        await bounded(session.waitForIdle(), "automatic continuation settlement");
        expect(host.requests.filter((context) => completionCount(context) > 0)).toHaveLength(1);
        expect(savedResults(session)).toHaveLength(1);
        expect(detailsSchema.parse(savedResults(session)[0]!.details).state).toBe("completed");
        const requests = host.requests.length;
        host.queue((context) => {
          expect(completionCount(context)).toBe(1);

          return fauxAssistantMessage("Later explicit reply");
        });
        await bounded(session.prompt("Later explicit prompt"), "later prompt");
        expect(host.requests).toHaveLength(requests + 1);
        expect(savedResults(session)).toHaveLength(1);
      },
      () => {
        completion.release();
        leaveEnd.resolve();
      },
      afterSubagents
    );
  }
);

// S9/S1: the process has failed, but a held lease release keeps its managed record active.
test("rejects abort after process exit and retains the real failed completion", async () => {
  const releaseLease = Promise.withResolvers<void>();
  const abortReady = Promise.withResolvers<void>();

  await fixture(
    async (host) => {
      const consumed = Promise.withResolvers<void>();
      host.queue(
        launchCall("finite-late"),
        async () => {
          await bounded(abortReady.promise, "post-exit abort request");
          const start = await (await host.started).started;

          return fauxAssistantMessage(fauxToolCall("subagent_abort", { task_id: start!.taskId }), {
            stopReason: "toolUse"
          });
        },
        // The task failed before the abort, so its result joins the run when the abort turn ends.
        (context) => {
          expect(completionCount(context)).toBe(1);
          expect(contentText(context.messages.at(-1)!.content)).toContain(
            "Background task failed:"
          );
          consumed.resolve();

          return fauxAssistantMessage("Failure consumed");
        }
      );
      const releasing = Promise.withResolvers<void>();
      // The wrapper releases the real lease after the held window.
      // oxlint-disable-next-line typescript/unbound-method
      const release = WriterLease.prototype.release;
      let held = false;
      vi.spyOn(WriterLease.prototype, "release").mockImplementation(async function (
        this: WriterLease
      ) {
        if (!held) {
          held = true;
          releasing.resolve();
          await bounded(releaseLease.promise, "lease release");
        }

        return release.call(this);
      });
      const prompt = host.session.prompt("Start the late background task");
      const run = await bounded(host.started, "child run creation");
      const id = (await bounded(run.started, "real child launch"))!.taskId;
      const record = async () => (await host.records()).find((item) => item.task_id === id);
      expect(await record()).toMatchObject({ state: "active" });
      expect(run.connection.process.kill("SIGTERM")).toBe(true);
      const exited = await bounded(run.done, "real child failure exit");
      expect(exited.outcome).toBe("failed");
      await bounded(releasing.promise, "held lease release");
      expect(await record()).toMatchObject({ state: "active" });
      abortReady.resolve();
      await vi.waitFor(() => expect(abortResults(host.session)).toHaveLength(1), {
        timeout: WAIT_MS
      });
      const result = abortResults(host.session)[0]!;
      expect(result.isError).toBe(true);
      expect(contentText(result.content)).toContain("Task is inactive");
      await bounded(consumed.promise, "failed background result consumption");
      await bounded(prompt, "post-exit prompt settlement");
      expect(await record()).toMatchObject({ state: "inactive", outcome: "failed" });
      expect(savedResults(host.session)).toHaveLength(1);
      expect(detailsSchema.parse(savedResults(host.session)[0]!.details).state).toBe("failed");
      expect(contentText(savedResults(host.session)[0]!.content)).toContain(exited.text);
    },
    () => {
      releaseLease.resolve();
      abortReady.resolve();
    },
    // The abort call reaches its tool while the task is active, and the cleanup then finishes.
    (pi) => {
      pi.on("tool_call", (event) => {
        if (event.toolName === "subagent_abort") releaseLease.resolve();
      });
    }
  );
});

// S9/R2: the owner confirms cancellation, then rejects a stale ancestor's second abort and its input.
test("confirms descendant cancellation and propagates the owner's inactive error", async () => {
  const abortTarget = Promise.withResolvers<string>();
  const staleTarget = Promise.withResolvers<string>();
  const inputTarget = Promise.withResolvers<string>();

  await fixture(
    async (host) => {
      host.queue(
        launchCall("owner-linger-abort"),
        async () =>
          fauxAssistantMessage(
            fauxToolCall("subagent_abort", {
              task_id: await bounded(abortTarget.promise, "active descendant target")
            }),
            { stopReason: "toolUse" }
          ),
        async () =>
          fauxAssistantMessage(
            fauxToolCall("subagent_abort", {
              task_id: await bounded(staleTarget.promise, "inactive descendant target")
            }),
            { stopReason: "toolUse" }
          ),
        async () =>
          fauxAssistantMessage(
            fauxToolCall("subagent", {
              description: "Stale descendant input",
              prompt: "reply",
              task_id: await bounded(inputTarget.promise, "inactive descendant input target")
            }),
            { stopReason: "toolUse" }
          ),
        fauxAssistantMessage("Descendant abort result received"),
        fauxAssistantMessage("Owner completion consumed")
      );
      const active = Promise.withResolvers<TaskRecord>();
      let stale: string | undefined;
      // The owner sends the descendant's end before its abort confirmation. Dropping that record leaves the supervisor with a stale active descendant.
      host.intercept((message) => {
        if (message.kind !== "task") return false;

        if (message.record.state === "active" && stale === undefined) {
          stale = message.record.task_id;
          active.resolve(message.record);
        }

        return message.record.task_id === stale && message.record.state === "inactive";
      });
      const prompt = host.session.prompt("Start the background owner");
      const owner = await bounded(host.started, "owner creation");
      const ownerId = (await bounded(owner.started, "owner launch"))!.taskId;
      const record = async (id: string) =>
        (await host.records()).find((item) => item.task_id === id);
      const descendant = await bounded(active.promise, "active descendant relay");
      expect(descendant.parent_task_id).toBe(ownerId);
      abortTarget.resolve(descendant.task_id);
      await vi.waitFor(() => expect(abortResults(host.session)).toHaveLength(1), {
        timeout: WAIT_MS,
        interval: 10
      });
      const confirmed = abortResults(host.session)[0]!;
      expect(confirmed.isError).toBe(false);
      expect(detailsSchema.parse(confirmed.details)).toMatchObject({
        task_id: descendant.task_id,
        state: "cancelled"
      });

      const history = async (label: string) => {
        const snapshot = await bounded(owner.entries(), label);

        return taskHistory(branchTo(snapshot.entries, snapshot.leafId), ownerId).get(
          descendant.task_id
        );
      };

      const before = await history("owner's inactive descendant record");
      expect(before).toMatchObject({
        state: "inactive",
        outcome: "cancelled"
      });
      expect(await record(descendant.task_id)).toMatchObject({ state: "active" });
      expect(await record(ownerId)).toMatchObject({ state: "active" });
      expect(owner.connection.process.exitCode).toBeNull();
      staleTarget.resolve(descendant.task_id);
      await vi.waitFor(() => expect(abortResults(host.session)).toHaveLength(2), {
        timeout: WAIT_MS,
        interval: 10
      });
      const result = abortResults(host.session)[1]!;
      expect(result.isError).toBe(true);
      expect(contentText(result.content)).toContain("Task is inactive");
      expect(await history("unchanged descendant in the real owner")).toEqual(before);
      expect(await record(ownerId)).toMatchObject({ state: "active" });
      // Only the owner resumes its inactive task: input that an ancestor routes on its stale record starts no run.
      const saved = await readFile(before!.session_file);
      inputTarget.resolve(descendant.task_id);
      const inputs = () =>
        host.session.sessionManager
          .getEntries()
          .flatMap((entry) =>
            entry.type === "message" &&
            entry.message.role === "toolResult" &&
            entry.message.toolName === "subagent"
              ? [entry.message]
              : []
          );
      // The first result is the owner's launch.
      await vi.waitFor(() => expect(inputs()).toHaveLength(2), { timeout: WAIT_MS, interval: 10 });
      expect(inputs()[1]!.isError).toBe(true);
      expect(contentText(inputs()[1]!.content)).toContain("Task is inactive");
      expect(await history("descendant without a new run in the real owner")).toEqual(before);
      expect(await readFile(before!.session_file)).toEqual(saved);
      expect(await record(ownerId)).toMatchObject({ state: "active" });
      // The owner holds its final reply until now.
      await releaseBarrier(host.directory, "run-release");
      await bounded(prompt, "owner completion settlement");
      expect(savedResults(host.session)).toHaveLength(1);
      expect(contentText(savedResults(host.session)[0]!.content)).toContain(
        "Cancelled by supervisor"
      );
    },
    () => {
      abortTarget.resolve("00000000-0000-0000-0000-000000000000");
      staleTarget.resolve("00000000-0000-0000-0000-000000000000");
      inputTarget.resolve("00000000-0000-0000-0000-000000000000");
    }
  );
});

// A command captures its binding; a tree navigation replaces the binding while the abort waits.
test("keeps a late abort command of a replaced binding out of the replacement", async () => {
  await fixture(
    async (host) => {
      const { session } = host;
      host.queue(fauxAssistantMessage("Anchor reply"));
      await bounded(session.prompt("Anchor"), "anchor prompt");
      const anchor = session.sessionManager.getLeafId()!;
      const returned = Promise.withResolvers<void>();
      host.queue(launchCall("slow"), () => {
        returned.resolve();

        return fauxAssistantMessage("Waiting for the slow task");
      });
      const prompt = session.prompt("Start the slow background task");
      const run = await bounded(host.started, "child run creation");
      const id = (await bounded(run.started, "real child launch"))!.taskId;
      // After the call returned, an abort ends the background wait and leaves the task running.
      await bounded(returned.promise, "returned background call");
      await bounded(session.abort(), "turn abort");
      await bounded(prompt, "prompt settlement");
      expect(await host.records()).toMatchObject([{ task_id: id, state: "active" }]);
      const cancelling = Promise.withResolvers<void>();
      // The child ignores the abort's stop request, so the abort waits for the navigation's stop.
      vi.spyOn(ChildRun.prototype, "cancel").mockImplementation(function (this: ChildRun) {
        cancelling.resolve();

        return this.done;
      });
      const notes = host.notes.length;
      const runner = session.extensionRunner;
      const aborting = runner
        .getCommand("subagents")!
        .handler(`abort ${id}`, runner.createCommandContext());
      await bounded(cancelling.promise, "held abort");
      await bounded(session.navigateTree(anchor), "tree navigation");
      await bounded(aborting, "late abort command");
      expect(host.notes.slice(notes)).toEqual([]);
      expect(await host.records()).toEqual([]);
      expect(session.sessionManager.getBranch().filter((entry) => entry.type === "custom")).toEqual(
        []
      );
    },
    () => {}
  );
});

// A tool call captures its binding; a tree navigation replaces the binding while the child's acknowledgement of the call's input waits.
test("fails active-task input of a replaced binding that the child acknowledges after the change", async () => {
  const changed = Promise.withResolvers<void>();
  await fixture(
    async (host) => {
      const { session } = host;
      host.queue(fauxAssistantMessage("Anchor reply"));
      await bounded(session.prompt("Anchor"), "anchor prompt");
      const anchor = session.sessionManager.getLeafId()!;
      const returned = Promise.withResolvers<void>();
      host.queue(launchCall("slow"), () => {
        returned.resolve();

        return fauxAssistantMessage("Waiting for the slow task");
      });
      const prompt = session.prompt("Start the slow background task");
      const run = await bounded(host.started, "child run creation");
      const id = (await bounded(run.started, "real child launch"))!.taskId;
      // After the call returned, an abort ends the background wait and leaves the task running.
      await bounded(returned.promise, "returned background call");
      await bounded(session.abort(), "turn abort");
      await bounded(prompt, "prompt settlement");
      expect(await host.records()).toMatchObject([{ task_id: id, state: "active" }]);
      const acknowledged = Promise.withResolvers<void>();
      // The spy calls the real method with each run as its receiver.
      // oxlint-disable-next-line typescript/unbound-method
      const input = ChildRun.prototype.input;
      vi.spyOn(ChildRun.prototype, "input").mockImplementation(async function (
        this: ChildRun,
        ...args
      ) {
        const disposition = await input.apply(this, args);
        acknowledged.resolve();
        await changed.promise;

        return disposition;
      });
      const sending = session
        .getToolDefinition("subagent")!
        .execute(
          "late-input",
          { description: "Late input", prompt: "reply", task_id: id },
          undefined,
          undefined,
          session.extensionRunner.createToolContext("late-input", undefined)
        );
      await bounded(acknowledged.promise, "held input acknowledgement");
      await bounded(session.navigateTree(anchor), "tree navigation");
      changed.resolve();
      await expect(bounded(sending, "late input")).rejects.toThrow("Subagent session ended");
      expect(await host.records()).toEqual([]);
    },
    () => changed.resolve()
  );
});

// RPC mode does not report a dismissed dialog to its client, so this case uses the SDK fixture's dialog signals.
test("closes a child dialog that is still open when its run ends", async () => {
  await fixture(
    async (host) => {
      const { session } = host;
      // The `late-dialogs` child opens a selection and an editor, and ends once the editor has its answer, which this fixture's editor gives at once.
      host.queue(
        fauxAssistantMessage(
          fauxToolCall("subagent", {
            description: "Open dialog fixture",
            prompt: "late-dialogs",
            model: FIXTURE_MODEL
          }),
          { stopReason: "toolUse" }
        ),
        fauxAssistantMessage("Dialog task finished")
      );
      await bounded(session.prompt("Start the dialog task"), "dialog task");
      const [result] = session.sessionManager
        .getEntries()
        .flatMap((entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "subagent"
            ? [entry.message]
            : []
        );
      expect(detailsSchema.parse(result?.details).state).toBe("completed");
      expect(host.selections).toHaveLength(1);
      expect(host.selections[0]!.aborted).toBe(true);
    },
    () => {}
  );
});

// Child replies and dialogs, and job output, carry terminal controls; Pi draws cards, dialogs, and custom UI as given.
test("keeps terminal controls of child and job text out of cards, dialogs, the panel, and its viewers", async () => {
  const terminal = {
    columns: 120,
    rows: 40,
    kittyProtocolActive: false,
    async drainInput() {},
    setProgress() {},
    setProgramStatus() {},
    start() {},
    stop() {},
    write() {},
    moveBy() {},
    hideCursor() {},
    showCursor() {},
    clearLine() {},
    clearFromCursor() {},
    clearScreen() {},
    setTitle() {}
  } satisfies Terminal;
  const tui = new TuiMainScreen(terminal);
  const dialogs: string[] = [];
  const views: Component[] = [];
  let theme: Theme | undefined;
  let events: ExtensionAPI["events"] | undefined;
  let opened: Promise<void> | undefined;
  // An erase, a window title, or a C1 control introducer. Pi's own styling uses none of them.
  const unsafe = (lines: string[]) =>
    lines.filter((line) =>
      ["\u001b[2J", "\u001b]0;", "\u009b"].some((marker) => line.includes(marker))
    );

  await fixture(
    async (host) => {
      const { session } = host;
      theme = session.extensionRunner.createContext().ui.theme;
      host.queue(
        fauxAssistantMessage(
          [
            fauxToolCall("subagent", {
              description: `Control task ${CONTROL_TEXT}`,
              prompt: "control-text",
              model: FIXTURE_MODEL
            }),
            fauxToolCall("job", {
              description: "Control job",
              command: "printf '\\033[2J\\033]0;job title\\007\\302\\2332Jjob output\\n'"
            })
          ],
          { stopReason: "toolUse" }
        ),
        fauxAssistantMessage("Control tasks started"),
        fauxAssistantMessage("Job result received")
      );
      await bounded(session.prompt("Start the control tasks"), "control tasks");
      const entries = session.sessionManager.getEntries();
      const calls = new Map(
        entries.flatMap((entry) =>
          entry.type === "message" && entry.message.role === "assistant"
            ? entry.message.content.flatMap((part) =>
                part.type === "toolCall" ? [[part.id, part.arguments] as const] : []
              )
            : []
        )
      );
      const results = entries.flatMap((entry) =>
        entry.type === "message" && entry.message.role === "toolResult" ? [entry.message] : []
      );
      expect(results.map((result) => result.toolName).sort()).toEqual(["job", "subagent"]);
      const cards = results.map((result) => {
        const card = new ToolExecutionComponent(
          result.toolName,
          result.toolCallId,
          calls.get(result.toolCallId),
          undefined,
          session.getToolDefinition(result.toolName),
          tui,
          host.directory
        );
        card.markExecutionStarted();
        card.setArgsComplete();
        card.updateResult(result);
        card.setExpanded(true);

        return card.render(120);
      });
      const task = detailsSchema.parse(
        results.find((result) => result.toolName === "subagent")!.details
      );
      const job = jobDetailsSchema.parse(
        results.find((result) => result.toolName === "job")!.details
      );
      expect(task.state).toBe("completed");
      expect(cards.flat().join("\n")).toContain("Control reply");

      expect(dialogs.length).toBeGreaterThan(1);
      expect(dialogs.filter(hasUnsafeTerminalControls)).toEqual([]);

      const runner = session.extensionRunner;
      opened = runner.getCommand("subagents")!.handler("", runner.createCommandContext());

      const shown = async (text: string) => {
        await vi.waitFor(() => expect(views[0]?.render(120).join("\n")).toContain(text), {
          timeout: WAIT_MS
        });

        return views[0]!.render(120);
      };

      // Pi puts a bash row's save failure into its truncation note.
      const child = taskHistory(session.sessionManager.getBranch(), null).get(task.task_id!)!;
      SessionManager.open(child.session_file).appendMessage({
        role: "bashExecution",
        command: "fixture command",
        output: "Tail kept",
        exitCode: 0,
        cancelled: false,
        truncated: true,
        fullOutputError: `Fixture write failure ${CONTROL_TEXT}`,
        timestamp: Date.now()
      });

      const board = await shown("Control task");
      events!.emit(OPEN_EVENT, { task_id: task.task_id, binding_id: task.binding_id });
      const transcript = await shown("Fixture write failure");
      expect(transcript.join("\n")).toContain("Control reply");
      events!.emit(OPEN_EVENT, { job_id: job.job_id, binding_id: job.binding_id });
      const log = await shown("job output");

      expect(views).toHaveLength(1);
      expect(unsafe([...cards.flat(), ...board, ...transcript, ...log])).toEqual([]);
    },
    () => {},
    (pi) => {
      events = pi.events;
    },
    {
      select: async (title, options) => {
        dialogs.push(title, ...options);

        return options[0];
      },
      async custom<T>(
        factory: (
          tui: TUI,
          theme: Theme,
          keys: KeybindingsManager,
          done: (result: T) => void
        ) => Component | Promise<Component>
      ) {
        const done = Promise.withResolvers<T>();
        // Pi's interactive keybindings extend this manager; the panel reads only its keys.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const keys = getKeybindings() as KeybindingsManager;
        views.push(await factory(tui, theme!, keys, done.resolve));

        return done.promise;
      }
    }
  );
  // The session's end closes the panel.
  await bounded(opened!, "panel close");
});

// J1: the first stop cause stays fixed. The held stop sends its first SIGTERM and runs the rest of the stop only once the abort reaches the job, so the abort lands while the job's process group is live under any load.
test.for([
  { kind: "timeout", when: "after the shell exited" },
  { kind: "trapped", when: "before the shell exits" }
] as const)(
  "delivers a timed-out job as failed after an abort during its stop $when",
  async ({ kind }) => {
    const requested = Promise.withResolvers<void>();
    const ready = Promise.withResolvers<void>();
    const admitted = Promise.withResolvers<void>();

    stops.hold = async (child, rest) => {
      requested.resolve();
      await ready.promise;
      process.kill(-child.pid!, "SIGTERM");
      await admitted.promise;
      await rest();
    };

    // The spy calls the real method with each registry as its receiver.
    // oxlint-disable-next-line typescript/unbound-method
    const abort = Jobs.prototype.abort;
    vi.spyOn(Jobs.prototype, "abort").mockImplementation(function (this: Jobs, ...args) {
      // The real method aborts the job's signal before it waits for the job.
      const done = abort.apply(this, args);
      admitted.resolve();

      return done;
    });
    const toolResults = (session: AgentSession, tool: string) =>
      session.sessionManager
        .getEntries()
        .flatMap((entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === tool
            ? [entry.message]
            : []
        );
    const jobResults = (session: AgentSession) =>
      session.sessionManager
        .getEntries()
        .flatMap((entry) =>
          entry.type === "custom_message" && entry.customType === JOB_RESULT_MESSAGE ? [entry] : []
        );

    try {
      await fixture(
        async (host) => {
          const { session } = host;
          host.queue(
            fauxAssistantMessage(
              fauxToolCall("job", { description: "Timed job", ...JOB_COMMANDS.get(kind)! }),
              { stopReason: "toolUse" }
            ),
            fauxAssistantMessage("Job started")
          );
          await bounded(session.prompt("Start the timed job"), "job start");
          const job = jobDetailsSchema.parse(toolResults(session, "job")[0]?.details);
          // The shell writes its process group once it is ready for the stop.
          const marker = join(host.directory, "work", "job-group");
          await vi.waitFor(
            async () => expect((await readFile(marker, "utf8")).trim()).not.toBe(""),
            { timeout: WAIT_MS }
          );
          const group = Number((await readFile(marker, "utf8")).trim());
          await bounded(requested.promise, "timeout stop");
          ready.resolve();

          if (kind === "timeout")
            // The shell exits on SIGTERM; its member ignores it.
            await vi.waitFor(async () => expect(await processStat(group)).toBeUndefined(), {
              timeout: WAIT_MS
            });
          else {
            // The shell records the SIGTERM and runs on.
            await vi.waitFor(
              () =>
                expect(readFile(join(host.directory, "work", "job-term"))).resolves.toBeDefined(),
              { timeout: WAIT_MS }
            );
            expect(await processStat(group)).toBeDefined();
          }

          expect(groupAlive(group)).toBe(true);

          const before = host.requests.length;
          host.queue(
            fauxAssistantMessage(fauxToolCall("job_abort", { job_id: job.job_id }), {
              stopReason: "toolUse"
            }),
            fauxAssistantMessage("Job result received")
          );
          await bounded(session.prompt("Abort the timed job"), "job abort");
          await bounded(session.waitForIdle(), "job result delivery");
          expect(
            jobDetailsSchema.parse(toolResults(session, "job_abort")[0]?.details)
          ).toMatchObject({ outcome: "failed", error: "timed out after 1 s" });
          const results = jobResults(session);
          expect(results).toHaveLength(1);
          expect(results[0]).toMatchObject({
            details: { state: "inactive", outcome: "failed", exit_code: null }
          });
          // The run that took the abort consumes the result in its next request, which ends it.
          const text = contentText(results[0]!.content);
          const requests = host.requests.slice(before);
          expect(
            requests.map(
              (context) =>
                context.messages.filter(
                  (message) => message.role === "user" && contentText(message.content) === text
                ).length
            )
          ).toEqual([0, 1]);
          expect(requests[1]!.messages.at(-1)).toMatchObject({ role: "user" });
          expect(contentText(requests[1]!.messages.at(-1)!.content)).toBe(text);
          expect(session.isIdle).toBe(true);
          expect(session.messages.at(-1)).toMatchObject({
            role: "assistant",
            content: [{ type: "text", text: "Job result received" }]
          });
        },
        () => {
          ready.resolve();
          admitted.resolve();
        },
        undefined,
        undefined,
        true
      );
    } finally {
      stops.hold = undefined;
    }
  }
);
