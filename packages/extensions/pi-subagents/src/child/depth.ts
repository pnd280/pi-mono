import { DEPTH_ENV, TASK_ID_ENV } from "../constants.ts";

function inherit(name: string, variable: string): string | undefined {
  const key = Symbol.for(`pi-subagents.${name}`);
  if (!Reflect.has(process, key)) Reflect.set(process, key, process.env[variable]);
  delete process.env[variable];
  const value: unknown = Reflect.get(process, key);

  return typeof value === "string" ? value : undefined;
}

export const processDepth = Number(inherit("depth", DEPTH_ENV) ?? 0);

export const processTaskId = inherit("task-id", TASK_ID_ENV);
