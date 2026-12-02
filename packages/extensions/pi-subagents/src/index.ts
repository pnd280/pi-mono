import { isAbsolute } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { codemodeNoticeHook } from "@pi-mono/libs/codemode-notice";
import { lazyImport } from "@pi-mono/libs/lazy-import";
import { joinLifecycle } from "@pi-mono/libs/lifecycle";
import { displayText } from "@pi-mono/libs/tui/terminal-text";
import { registerWorkingMessage } from "@pi-mono/libs/working-message";
import { counterChannel, type Counter } from "pi-agent-summary/counters";
import { z } from "zod";

import { navigationLeaf, SessionBinding, type BindingSession } from "./binding.ts";
import { processDepth, processTaskId } from "./child/depth.ts";
import { getPiInvocation, type PiInvocation } from "./child/invocation.ts";
import { joinChildPrompt } from "./child/prompt.ts";
import { remindTasks } from "./compaction.ts";
import { loadConfig } from "./config.ts";
import { OPEN_EVENT } from "./constants.ts";
import { begin, currentRun, send } from "./coordination/begin.ts";
import {
  controlSchema,
  decode,
  slotReplySchema,
  type ChildMessage
} from "./coordination/protocol.ts";
import { Delivery } from "./delivery.ts";
import { shellOptions } from "./jobs/registry.ts";
import { createJobAbortTool, createJobTool } from "./jobs/tool.ts";
import { installLateUsagePatch } from "./late-usage.ts";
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
  const taskId = processTaskId;
  installLateUsagePatch();
  const lifecycle = joinLifecycle(pi, { id: "pi-subagents" });
  if (depth > 0 && taskId) joinChildPrompt(pi);
  const waiting = registerWorkingMessage(pi, {
    id: "pi-subagents.waiting",
    label: "Background wait",
    contributor: "pi-subagents",
    ownerRank: 300
  });
  const binding = new SessionBinding();

  const action = z.union([
    z.object({ task_id: z.string().min(1), binding_id: z.string().min(1) }),
    z.object({ job_id: z.string().min(1), binding_id: z.string().min(1) })
  ]);
  const unsubscribe = pi.events.on(OPEN_EVENT, (value) => {
    const parsed = action.safeParse(value).data;
    if (!parsed) return;
    void binding
      .current()
      .then((bound) => {
        if (!bound) return;
        if ("job_id" in parsed) {
          if (parsed.binding_id === bound.jobs.bindingId)
            return bound.panels.openJob(parsed.job_id);
        } else if (parsed.binding_id === bound.tasks.bindingId)
          return bound.panels.open(parsed.task_id);
      })
      .catch(() => {});
  });
  const emitOpen = (task_id: string, binding_id?: string) =>
    pi.events.emit(OPEN_EVENT, { task_id, binding_id });
  const emitOpenJob = (job_id: string, binding_id?: string) =>
    pi.events.emit(OPEN_EVENT, { job_id, binding_id });

  const currentTasks = async () => {
    const bound = await binding.current();
    if (!bound) throw new Error("Subagent session ended");

    return bound.tasks;
  };

  const currentJobs = async () => {
    const bound = await binding.current();
    if (!bound) throw new Error("Job session ended");

    return bound.jobs;
  };

  let jobsOn = false;
  const foreignBash = () =>
    pi.getAllTools().some((tool) => tool.name === "bash" && tool.sourceInfo.source !== "builtin");
  pi.registerCommand("subagents", {
    description:
      "List tasks or jobs, show <task_id> (--since, --limit, --last) or <job_id>, abort <task_id|job_id>, or background [task_id]",
    handler: async (args, ctx) => {
      const reserved = /^(begin|slot|control) (.*)$/s.exec(args.trim());

      if (reserved && depth > 0 && taskId) {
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

  const session = (ctx: ExtensionContext): BindingSession & { docs: string } => {
    const { docs, warnings, ...config } = loadConfig(ctx.cwd, {
      projectTrusted: ctx.isProjectTrusted()
    });
    for (const warning of warnings)
      ctx.ui.notify(displayText(`pi-subagents: ${warning}`), "warning");
    const extension = pi
      .getCommands()
      .find((command) => command.source === "extension" && command.name === "subagents")
      ?.sourceInfo.path;
    const sessionId = ctx.sessionManager.getSessionId();

    return {
      docs,
      config,
      branch: () => ctx.sessionManager.getBranch(),
      tasks: {
        depth,
        sessionId,
        invocation: options.invocation ?? getPiInvocation(),
        launch: () => ({
          model: ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
          thinking: pi.getThinkingLevel(),
          cwd: ctx.cwd,
          trusted: ctx.isProjectTrusted(),
          parentSession: ctx.sessionManager.getSessionFile()
        }),
        ...(extension && isAbsolute(extension) ? { extension } : {}),
        ...(depth > 0 && taskId
          ? { taskId, send: (message: ChildMessage) => send(ctx.ui, message) }
          : {})
      },
      jobs: {
        ...shellOptions(pi.getSettings()),
        sessionId,
        cwd: ctx.cwd,
        started: () => pi.events.emit(counterChannel, startedJobs),
        foreignBash
      },
      append: (type, data) => pi.appendEntry(type, data),
      warn: (message) => ctx.ui.notify(displayText(message), "warning"),
      delivery: new Delivery(pi, ctx, depth, waiting, config.resultDelivery),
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
    const taskExposure = tasks ? "model-only" : "hidden";
    const jobExposure = jobs ? "model-only" : "hidden";
    const subagent = createSubagentTool({
      current: currentTasks,
      open: emitOpen,
      delegated: () => pi.events.emit(counterChannel, delegated),
      docs,
      templates
    });
    const abort = createAbortTool(currentTasks, emitOpen);
    const job = createJobTool(currentJobs, emitOpenJob, delivers);
    const jobAbort = createJobAbortTool(currentJobs, emitOpenJob);
    pi.registerTool({
      ...subagent,
      prepareLoadout: codemodeNoticeHook(subagent.name, subagent.description),
      exposure: taskExposure
    });
    pi.registerTool({
      ...abort,
      prepareLoadout: codemodeNoticeHook(abort.name, abort.description),
      exposure: taskExposure
    });
    pi.registerTool({
      ...job,
      prepareLoadout: codemodeNoticeHook(job.name, job.description),
      exposure: jobExposure
    });
    pi.registerTool({
      ...jobAbort,
      prepareLoadout: codemodeNoticeHook(jobAbort.name, jobAbort.description),
      exposure: jobExposure
    });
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

  const open = async (ctx: ExtensionContext, { docs, ...opened } = session(ctx)) => {
    await binding.open(opened);
    const { maxDepth, jobs, templates } = opened.config;
    const foreign = jobs && foreignBash();
    if (foreign) ctx.ui.notify(FOREIGN_BASH_WARNING, "warning");
    jobsOn = jobs && !foreign;
    const delivers = depth === 0 && ctx.mode !== "print" && ctx.mode !== "json";
    registerTools({
      tasks: depth < maxDepth,
      jobs: jobsOn,
      docs,
      templates: templateGuidance(templates),
      delivers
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
  pi.on("session_before_fork", async () => {
    if (currentRun() !== undefined) return { cancel: true };
    await binding.beforeChange();
  });
  pi.on("session_before_switch", async () => {
    if (currentRun() !== undefined) return { cancel: true };
    await binding.beforeChange();
  });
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
