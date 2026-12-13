import { rm } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import {
  initTheme,
  SessionManager,
  ToolExecutionComponent,
  type ExtensionAPI,
  type KeybindingsManager,
  type Theme
} from "@earendil-works/pi-coding-agent";
import { getKeybindings, TuiMainScreen, type Component, type TUI } from "@earendil-works/pi-tui";
import { hasUnsafeTerminalControls } from "@pi-mono/libs/tui/terminal-text";
import { headlessTerminal } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createSdkSession } from "@pi-mono/libs/validation/sdk-session";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { DEPTH_ENV, TASK_ID_ENV } from "../src/constants.ts";
import { detailsSchema, jobDetailsSchema, OPEN_EVENT } from "../src/contract.ts";
import subagents from "../src/index.ts";
import { taskHistory } from "../src/tasks/records.ts";
import { bounded } from "./fixture.ts";
import { killFixtureProcesses, remainingProcesses } from "./processes.ts";
import { CONTROL_TEXT, FIXTURE_MODEL } from "./provider.ts";
import { createFixtureWorkspace, fixtureLaunch } from "./workspace.ts";

test.skipIf(process.platform !== "linux")(
  "keeps terminal controls of child and job text out of cards, dialogs, the panel, and its viewers",
  async () => {
    const tui = new TuiMainScreen({ ...headlessTerminal(), columns: 120, rows: 40 });
    const dialogs: string[] = [];
    const views: Component[] = [];
    let events: ExtensionAPI["events"] | undefined;
    let opened = Promise.resolve();
    const unsafe = (lines: string[]) =>
      lines.filter((line) =>
        hasUnsafeTerminalControls(
          // oxlint-disable-next-line no-control-regex
          line.replaceAll(/\u001b\[[0-9;]*m|\u001b\]133;[ABC](?:\u0007|\u001b\\)/g, "")
        )
      );
    const directory = await createFixtureWorkspace({
      settings: { "ext.pi-subagents": { maxConcurrent: 2, maxDepth: 2, jobs: true } }
    });
    onTestFinished(async () => {
      try {
        const leaked = await remainingProcesses(directory);
        await killFixtureProcesses(directory);
        expect(leaked).toEqual([]);
      } finally {
        await rm(directory, { recursive: true, force: true });
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
      }
    });
    onTestFinished(() => bounded(opened, "panel close"));
    const launch = await fixtureLaunch(directory);
    for (const name of Object.keys(process.env)) vi.stubEnv(name, undefined);
    for (const [name, value] of Object.entries(launch.options.env)) vi.stubEnv(name, value);
    vi.stubEnv(DEPTH_ENV, undefined);
    vi.stubEnv(TASK_ID_ENV, undefined);
    const invocation = { command: launch.command, args: [launch.args[0]!] };
    const faux = fauxProvider({ provider: "terminal-text", models: [{ id: "offline" }] });
    initTheme();
    const { session, errors } = await createSdkSession(
      { cwd: launch.options.cwd, agentDir: join(directory, "agent") },
      {
        extensions: [
          (pi) => subagents(pi, { invocation }),
          (pi) => {
            events = pi.events;
          }
        ],
        provider: faux.provider,
        model: faux.getModel(),
        tools: "extensions",
        mode: "tui",
        ui: {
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
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            const keys = getKeybindings() as KeybindingsManager;
            const { theme } = session.extensionRunner.createContext().ui;
            views.push(await factory(tui, theme, keys, done.resolve));

            return done.promise;
          }
        }
      }
    );
    const runner = session.extensionRunner;
    faux.appendResponses([
      fauxAssistantMessage(
        [
          fauxToolCall("subagent", {
            description: `Control task ${CONTROL_TEXT}`,
            prompt: "control-text",
            model: FIXTURE_MODEL
          }),
          fauxToolCall("job", {
            description: `Control job ${CONTROL_TEXT}`,
            command: `: 'Control command ${CONTROL_TEXT}'; printf '\\033[2J\\033]0;job title\\007\\302\\2332Jjob output\\n'`
          })
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Control tasks started"),
      fauxAssistantMessage("Job result received")
    ]);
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
    const cards = Object.fromEntries(
      results.map((result) => {
        const card = new ToolExecutionComponent(
          result.toolName,
          result.toolCallId,
          calls.get(result.toolCallId),
          undefined,
          session.getToolDefinition(result.toolName),
          tui,
          directory
        );
        card.markExecutionStarted();
        card.setArgsComplete();
        card.updateResult(result);
        card.setExpanded(true);

        return [result.toolName, card.render(120)] as const;
      })
    );
    const task = detailsSchema.parse(
      results.find((result) => result.toolName === "subagent")!.details
    );
    const job = jobDetailsSchema.parse(
      results.find((result) => result.toolName === "job")!.details
    );
    expect(task.state).toBe("completed");
    expect(cards.subagent!.join("\n")).toContain("Control task");
    expect(cards.subagent!.join("\n")).toContain("Control reply");
    expect(cards.job!.join("\n")).toContain("Control job");
    expect(cards.job!.join("\n")).toContain("Control command");

    expect(dialogs.join("\n")).toContain("Control dialog");
    expect(dialogs.join("\n")).toContain("Control option");
    expect(dialogs.filter(hasUnsafeTerminalControls)).toEqual([]);

    opened = runner.getCommand("subagents")!.handler("", runner.createCommandContext());

    const shown = async (text: string) => {
      await vi.waitFor(() => expect(views[0]?.render(120).join("\n")).toContain(text), {
        timeout: STEP_TIMEOUT_MS
      });

      return views[0]!.render(120);
    };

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
    expect(board.join("\n")).toContain("Control job");
    events!.emit(OPEN_EVENT, { task_id: task.task_id, binding_id: task.binding_id });
    const transcript = await shown("Fixture write failure");
    expect(transcript.join("\n")).toContain("Control reply");
    events!.emit(OPEN_EVENT, { job_id: job.job_id, binding_id: job.binding_id });
    const log = await shown("job output");
    expect(log.join("\n")).toContain("Control job");
    expect(log.join("\n")).toContain("Control command");

    expect(views).toHaveLength(1);
    expect(unsafe([...cards.subagent!, ...cards.job!, ...board, ...transcript, ...log])).toEqual(
      []
    );
    expect(errors).toEqual([]);
  }
);
