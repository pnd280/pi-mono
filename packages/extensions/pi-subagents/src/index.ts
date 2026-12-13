import { isAbsolute, resolve } from "node:path";

import type {
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { codemodeNoticeHook } from "@pi-mono/libs/codemode-notice";
import { lazyImport } from "@pi-mono/libs/lazy-import";
import { joinLifecycle } from "@pi-mono/libs/lifecycle";
import { notice } from "@pi-mono/libs/notices";
import { registerWorkingMessage } from "@pi-mono/libs/working-message";
import { counterChannel, type Counter } from "pi-agent-summary/counters";
import { z } from "zod";

import { SessionBinding, type BindingSession } from "./binding.ts";
import { processDepth, processTaskId } from "./child/depth.ts";
import { getPiInvocation, type PiInvocation } from "./child/invocation.ts";
import { joinChildPrompt } from "./child/prompt.ts";
import { remindTasks } from "./compaction.ts";
import { loadConfig } from "./config.ts";
import { OPEN_EVENT } from "./contract.ts";
import { begin, currentRun, send } from "./coordination/begin.ts";
import {
  controlSchema,
  decode,
  slotReplySchema,
  type ChildMessage
} from "./coordination/protocol.ts";
import { Delivery } from "./delivery.ts";
import { navigationLeaf } from "./history/sessions.ts";
import { shellOptions } from "./jobs/registry.ts";
import { createJobAbortTool, createJobTool } from "./jobs/tool.ts";
import { createAbortTool, createSubagentTool, templateGuidance } from "./tasks/tool.ts";

const loadCommands = lazyImport(() => import("./commands.ts"));

const delegated: Counter = {
  id: "pi-subagents.delegated",
  verb: "delegated",
  singular: "task",
  plural: "tasks"
};

const startedJobs: Counter = {
  id: "pi-subagents.jobs",
  verb: "started",
  singular: "job",
  plural: "jobs"
};

const FOREIGN_BASH_WARNING =
  "pi-subagents: job and job_abort are off because another extension owns bash";

export default function subagents(
  pi: ExtensionAPI,
  options: { invocation?: PiInvocation } = {}
): void {
  const depth = processDepth;
  const taskId = depth > 0 ? processTaskId : undefined;
  const lifecycle = joinLifecycle(pi, { id: "pi-subagents" });
  if (taskId) joinChildPrompt(pi);
  const waiting = registerWorkingMessage(pi, {
    id: "pi-subagents.waiting",
    label: "Background wait",
    contributor: "pi-subagents"
  });
  const binding = new SessionBinding();

  const action = z.union([
    z.object({ task_id: z.string().min(1), binding_id: z.string().min(1) }),
    z.object({ job_id: z.string().min(1), binding_id: z.string().min(1) })
  ]);
  const unsubscribe = pi.events.on(OPEN_EVENT, (value) => {
    const parsed = action.safeParse(value).data;
    if (!parsed) return;
    binding.openFromClick((bound) => {
      if ("job_id" in parsed) {
        if (parsed.binding_id === bound.jobs.bindingId) return bound.panels.openJob(parsed.job_id);
      } else if (parsed.binding_id === bound.tasks.bindingId)
        return bound.panels.open(parsed.task_id);
    });
  });
  const emitOpen = (task_id: string, binding_id: string) =>
    pi.events.emit(OPEN_EVENT, { task_id, binding_id });
  const emitOpenJob = (job_id: string, binding_id: string) =>
    pi.events.emit(OPEN_EVENT, { job_id, binding_id });

  const requireBound = async (ended: string) => {
    const bound = await binding.current();
    if (!bound) throw new Error(ended);

    return bound;
  };

  const currentTasks = async () => (await requireBound("Subagent session ended")).tasks;
  const currentJobs = async () => (await requireBound("Job session ended")).jobs;

  let jobsOn = false;
  const foreignBash = () =>
    pi.getAllTools().some((tool) => tool.name === "bash" && tool.sourceInfo.source !== "builtin");
  pi.registerCommand("subagents", {
    description:
      "List tasks or jobs, show <task_id> (--since, --limit, --last) or <job_id>, abort <task_id|job_id>, or background [task_id]",
    handler: async (args, ctx) => {
      const reserved = /^(begin|slot|control) (.*)$/s.exec(args.trim());

      if (reserved && taskId) {
        const [, name, payload = ""] = reserved;
        if (name === "begin") return begin(pi, payload, ctx);
        const tasks = (await binding.current())?.tasks;
        if (!tasks) throw new Error("Subagent session has not started");

        if (name === "slot") {
          const reply = decode(slotReplySchema, payload);
          if (!reply) throw new Error("Invalid subagent slot reply");

          return tasks.slot(reply);
        }

        const control = decode(controlSchema, payload);
        if (!control) throw new Error("Invalid subagent control request");

        return tasks.control(control);
      }

      const bound = await binding.current();
      if (!args.trim() && ctx.mode === "tui") return bound?.panels.open();
      const { runCommand } = await loadCommands();

      return runCommand(args, bound, {
        notify: (message, type) => {
          if (binding.isCurrent(bound)) ctx.ui.notify(message, type);
        }
      });
    }
  });

  const session = (
    ctx: ExtensionContext
  ): BindingSession & { docs: string; deliversAfterSettle: boolean } => {
    const { docs, warnings, ...config } = loadConfig(ctx.cwd, {
      projectTrusted: ctx.isProjectTrusted()
    });
    for (const warning of warnings) notice(ctx, `pi-subagents: ${warning}`, "warning");
    const extension = pi
      .getCommands()
      .find((command) => command.source === "extension" && command.name === "subagents")
      ?.sourceInfo.path;
    const sessionId = ctx.sessionManager.getSessionId();
    const deliversAfterSettle = depth === 0 && ctx.mode !== "print" && ctx.mode !== "json";

    return {
      docs,
      deliversAfterSettle,
      config,
      branch: () => ctx.sessionManager.getBranch(),
      tasks: {
        depth,
        sessionId,
        appendUsage: (record) => pi.appendUsage(record),
        invocation: options.invocation ?? getPiInvocation(),
        launch: () => ({
          model: ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
          thinking: pi.getThinkingLevel(),
          cwd: ctx.cwd,
          trusted: ctx.isProjectTrusted(),
          parentSession: ctx.sessionManager.getSessionFile(),
          sessionDir: resolve(ctx.sessionManager.getSessionDir())
        }),
        ...(extension && isAbsolute(extension) ? { extension } : {}),
        ...(taskId ? { taskId, send: (message: ChildMessage) => send(ctx.ui, message) } : {})
      },
      jobs: {
        ...shellOptions(pi.getSettings()),
        sessionId,
        cwd: ctx.cwd,
        started: () => pi.events.emit(counterChannel, startedJobs),
        foreignBash
      },
      append: (type, data) => pi.appendEntry(type, data),
      warn: (message) => notice(ctx, message, "warning"),
      delivery: new Delivery(pi, ctx, deliversAfterSettle, waiting, config.resultDelivery),
      ui: ctx
    };
  };

  let registered: { key: string; tasks: boolean; jobs: boolean } | undefined;

  const registerTools = ({
    tasks,
    jobs,
    docs,
    templates,
    delivers
  }: {
    tasks: boolean;
    jobs: boolean;
    docs: string;
    templates: string;
    delivers: boolean;
  }) => {
    const key = JSON.stringify([tasks, jobs, docs, templates, delivers]);
    if (key === registered?.key) return;
    const previous = registered;
    registered = { key, tasks, jobs };
    const active = previous ? pi.getActiveTools() : [];
    const register = <Params extends ToolDefinition["parameters"], Details, State>(
      tool: ToolDefinition<Params, Details, State>,
      on: boolean
    ) =>
      pi.registerTool({
        ...tool,
        prepareLoadout: codemodeNoticeHook(tool.name, tool.description),
        exposure: on ? "model-only" : "hidden"
      });
    register(
      createSubagentTool({
        current: currentTasks,
        open: emitOpen,
        delegated: () => pi.events.emit(counterChannel, delegated),
        docs,
        templates
      }),
      tasks
    );
    register(createAbortTool(currentTasks, emitOpen), tasks);
    register(createJobTool(currentJobs, emitOpenJob, delivers), jobs);
    register(createJobAbortTool(currentJobs, emitOpenJob), jobs);
    if (!previous) return;
    const turnedOn = [
      ...(tasks && !previous.tasks ? ["subagent", "subagent_abort"] : []),
      ...(jobs && !previous.jobs ? ["job", "job_abort"] : [])
    ];
    const now = pi.getActiveTools();
    const kept = now.filter((name) => active.includes(name) || turnedOn.includes(name));
    if (kept.length < now.length) pi.setActiveTools(kept);
  };

  registerTools({ tasks: true, jobs: true, docs: "", templates: "", delivers: depth === 0 });

  const open = async (
    ctx: ExtensionContext,
    { docs, deliversAfterSettle, ...opened } = session(ctx)
  ) => {
    await binding.open(opened);
    const { maxDepth, jobs, templates } = opened.config;
    const foreign = jobs && foreignBash();
    if (foreign) notice(ctx, FOREIGN_BASH_WARNING, "warning");
    jobsOn = jobs && !foreign;
    registerTools({
      tasks: depth < maxDepth,
      jobs: jobsOn,
      docs,
      templates: templateGuidance(templates),
      delivers: deliversAfterSettle
    });
  };

  lifecycle.onSessionStart(async (_event, ctx, arrival) => {
    const started = session(ctx);
    arrival.claimShortcut(started.config.shortcut, {
      description: "Open the subagents panel",
      handler: async () => (await binding.current())?.panels.open()
    });
    await open(ctx, started);
  });
  pi.on("session_before_tree", async (event, ctx) => {
    if (currentRun() !== undefined) return { cancel: true };
    const { targetId } = event.preparation;
    if (
      navigationLeaf(ctx.sessionManager.getEntry(targetId), targetId) !==
      ctx.sessionManager.getLeafId()
    )
      await binding.beforeChange();
  });
  pi.on("session_tree", async (event, ctx) => {
    if (event.oldLeafId !== event.newLeafId) await open(ctx);
    else await binding.current();
  });

  const beforeChange = async () => {
    if (currentRun() !== undefined) return { cancel: true };
    await binding.beforeChange();
  };

  pi.on("session_before_fork", beforeChange);
  pi.on("session_before_switch", beforeChange);
  lifecycle.onAgentStart(() => binding.runStarted());
  pi.on("turn_end", (event) => binding.delivery?.turn(event));
  pi.on("agent_end", (event, ctx) => binding.delivery?.end(event, ctx));
  pi.on("agent_settled", (_event, ctx) => binding.delivery?.settled(ctx));
  pi.on("agent_before_settle", () => binding.delivery?.settle());
  pi.on("session_compact", async () => {
    const bound = await binding.current();
    if (bound) remindTasks(pi, bound.tasks, jobsOn ? bound.jobs : undefined);
  });
  lifecycle.onSessionShutdown(
    () => {
      unsubscribe();
      binding.revoke();
    },
    (event) =>
      binding.close(event.reason === "new" || event.reason === "resume" || event.reason === "fork")
  );
}
