import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { setTimeout } from "node:timers/promises";

import { hasErrorCode } from "@pi-mono/utils/errors";

import { KILL_GRACE_MS } from "../constants.ts";

const GROUP_CHECK_MS = 50;

const KILL_CHECK_MS = 1_000;

const OUTPUT_CHECK_MS = 10;

const OUTPUT_IDLE_CHECKS = 10;

const OUTPUT_DRAIN_MS = 2_000;

export const asError = (error: unknown) =>
  error instanceof Error ? error : new Error(String(error));

export function processOptions(): Pick<SpawnOptions, "detached" | "windowsHide"> {
  return process.platform === "win32" ? { detached: false, windowsHide: true } : { detached: true };
}

export function isAlive(child: ChildProcess): boolean {
  return child.pid !== undefined && child.exitCode === null && child.signalCode === null;
}

function signalProcess(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (!hasErrorCode(error, "ESRCH")) throw error;
  }
}

export function killGroupSync(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;

  if (process.platform === "win32") {
    const killer = spawn(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
      ["/F", "/T", "/PID", String(pid)],
      { stdio: "ignore", detached: true, windowsHide: true }
    );
    killer.once("error", () => {});
    killer.unref();
  } else signalProcess(-pid, "SIGKILL");
}

export function terminateTree(
  child: ChildProcess,
  onError: (error: Error) => void
): Promise<void> | undefined {
  const root = child.pid;
  if (root === undefined || !isAlive(child)) return undefined;
  if (process.platform === "win32") return forceStop(child, onError);

  const owned = new Set([root]);
  const groups = new Set([root]);

  try {
    signalProcess(-root, "SIGSTOP");
    let added: boolean;

    do {
      added = false;
      const processes = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid="], {
        encoding: "utf8"
      });

      for (const line of processes.trim().split("\n")) {
        const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
        if (
          pid === undefined ||
          parent === undefined ||
          group === undefined ||
          !owned.has(parent) ||
          owned.has(pid)
        )
          continue;
        signalProcess(pid, "SIGSTOP");
        owned.add(pid);
        if (pid === group) groups.add(group);
        added = true;
      }
    } while (added);
  } catch (error) {
    onError(asError(error));
  } finally {
    for (const pid of [...owned].reverse()) {
      try {
        if (groups.has(pid)) signalProcess(-pid, "SIGKILL");
        signalProcess(pid, "SIGKILL");
      } catch (error) {
        onError(asError(error));
      }
    }
  }

  return undefined;
}

export function forceStop(
  child: ChildProcess,
  onError: (error: Error) => void,
  { reportTaskkillFailure = false }: { reportTaskkillFailure?: boolean } = {}
): Promise<void> {
  const pid = child.pid;

  if (pid === undefined || !isAlive(child)) return Promise.resolve();

  if (process.platform === "win32") {
    const killer = spawn(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
      ["/F", "/T", "/PID", String(pid)],
      { stdio: "ignore", windowsHide: true }
    );

    return new Promise((resolve) => {
      killer.once("error", (error) => {
        onError(error);
        resolve();
      });
      killer.once("exit", (code) => {
        if (code !== 0 && (reportTaskkillFailure || isAlive(child)))
          onError(new Error(`taskkill exited with code ${code}`));
        resolve();
      });
    });
  }

  return stopGroup(pid).catch((error: unknown) => {
    onError(asError(error));
  });
}

export function stopRemainingGroup(
  child: ChildProcess,
  onError: (error: Error) => void
): Promise<void> | undefined {
  const pid = child.pid;
  if (pid === undefined || process.platform === "win32") return undefined;

  try {
    if (signalGroup(pid, 0) === "gone") return undefined;
  } catch (error) {
    onError(asError(error));

    return undefined;
  }

  return stopGroup(pid).catch((error: unknown) => {
    onError(asError(error));
  });
}

function signalGroup(pgid: number, signal: NodeJS.Signals | 0): "sent" | "gone" | "denied" {
  try {
    process.kill(-pgid, signal);

    return "sent";
  } catch (error) {
    if (hasErrorCode(error, "ESRCH")) return "gone";
    if (hasErrorCode(error, "EPERM")) return "denied";
    throw error;
  }
}

async function stopGroup(pgid: number): Promise<void> {
  let state = signalGroup(pgid, "SIGTERM");
  const kill = performance.now() + KILL_GRACE_MS;

  while (state !== "gone" && performance.now() < kill) {
    await setTimeout(GROUP_CHECK_MS);
    state = signalGroup(pgid, 0);
  }

  if (state !== "gone") state = signalGroup(pgid, "SIGKILL");
  const end = performance.now() + KILL_CHECK_MS;

  while (state !== "gone" && performance.now() < end) {
    await setTimeout(GROUP_CHECK_MS);
    state = signalGroup(pgid, 0);
  }

  if (state === "sent") throw new Error(`Process group ${pgid} still has members after SIGKILL`);
  if (state === "denied")
    throw new Error(`Process group ${pgid} cannot be checked after SIGKILL (EPERM)`);
}

export async function drainOutput(
  streams: readonly Readable[],
  closed: () => boolean
): Promise<boolean> {
  let chunks = 0;

  const receive = () => {
    chunks++;
  };

  for (const stream of streams) stream.on("data", receive);
  const end = performance.now() + OUTPUT_DRAIN_MS;
  let idle = 0;

  while (!closed() && idle < OUTPUT_IDLE_CHECKS && performance.now() < end) {
    const before = chunks;
    await setTimeout(OUTPUT_CHECK_MS);
    idle = chunks === before ? idle + 1 : 0;
  }

  for (const stream of streams) stream.off("data", receive);

  return closed();
}
