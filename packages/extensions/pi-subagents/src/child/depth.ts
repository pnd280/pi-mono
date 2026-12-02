import { DEPTH_ENV, TASK_ID_ENV } from "../constants.ts";

const depthKey = Symbol.for("pi-subagents.depth");
const retained: unknown = Reflect.get(process, depthKey);
const value = process.env[DEPTH_ENV];
delete process.env[DEPTH_ENV];

export const processDepth = typeof retained === "number" ? retained : Number(value ?? 0);

Reflect.set(process, depthKey, processDepth);
const taskKey = Symbol.for("pi-subagents.task-id");
const retainedTask: unknown = Reflect.get(process, taskKey);

export const processTaskId =
  typeof retainedTask === "string" ? retainedTask : process.env[TASK_ID_ENV];

delete process.env[TASK_ID_ENV];
Reflect.set(process, taskKey, processTaskId);
