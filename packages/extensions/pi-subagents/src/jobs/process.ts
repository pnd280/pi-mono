import { spawn, type ChildProcess } from "node:child_process";
import { addAbortListener } from "node:events";
import { constants } from "node:os";

import {
  getShellConfig,
  SHELL_COMMAND_ENV_VAR,
  type BashOperations
} from "@earendil-works/pi-coding-agent";

import { drainOutput, forceStop, processOptions, stopRemainingGroup } from "../child/platform.ts";

function startShell(
  shellPath: string | undefined,
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv | undefined
) {
  const config = getShellConfig(shellPath);
  const transport = config.commandTransport ?? "argv";
  const stdin = transport === "stdin";
  const args = transport === "argv" ? [...config.args, command] : config.args;
  const options = {
    cwd,
    env: transport === "env" ? { ...(env ?? process.env), [SHELL_COMMAND_ENV_VAR]: command } : env,
    ...processOptions(),
    windowsHide: true
  };
  const child = stdin
    ? spawn(config.shell, args, { ...options, stdio: ["pipe", "pipe", "pipe"] })
    : spawn(config.shell, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  child.stdin?.on("error", () => {});
  if (stdin) child.stdin?.end(command);

  return child;
}

export type JobEnd = {
  cause: "timeout" | "aborted" | undefined;
  signal: NodeJS.Signals | null;
};

export function jobOperations({
  shellPath,
  onData,
  onStopError,
  onSpawn,
  onEnd
}: {
  shellPath: string | undefined;
  onData: (data: Buffer) => void;
  onStopError: (error: Error) => void;
  onSpawn: (child: ChildProcess) => () => void;
  onEnd: (end: JobEnd) => void;
}): BashOperations {
  return {
    async exec(command, cwd, { signal, timeout, env }) {
      if (signal?.aborted) {
        onEnd({ cause: "aborted", signal: null });
        throw new Error("aborted");
      }

      const child = startShell(shellPath, command, cwd, env);
      const release = onSpawn(child);
      let forced: Promise<void> | undefined;
      const state = { exited: false, closed: false, stuck: false };
      let cause: "timeout" | "aborted" | undefined;
      let stopError: Error | undefined;
      const failedStop = Promise.withResolvers<null>();

      const stopFailed = (error: Error) => {
        stopError ??= error;
        onStopError(error);
      };

      const stop = (reason: "timeout" | "aborted") => {
        if (!state.exited) cause ??= reason;
        forced ??= state.exited
          ? stopRemainingGroup(child, stopFailed)
          : forceStop(child, stopFailed, { reportTaskkillFailure: true });
        if (forced)
          void forced.then(() => {
            if (stopError && !state.exited) {
              state.stuck = true;
              failedStop.resolve(null);
            }
          });
      };

      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("close", () => (state.closed = true));
      const exit = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code: number | null) => {
          state.exited = true;
          forced ??= stopRemainingGroup(child, stopFailed);
          resolve(code);
        });
      });

      try {
        let code: number | null;

        try {
          using _timer =
            timeout === undefined ? undefined : setTimeout(() => stop("timeout"), timeout * 1000);
          using _listener = signal && addAbortListener(signal, () => stop("aborted"));
          code = await Promise.race([exit, failedStop.promise]);
        } finally {
          await forced;
          release();
        }

        if (!state.stuck && !(await drainOutput([child.stdout, child.stderr], () => state.closed)))
          onStopError(new Error("Output can be incomplete: job pipes did not reach EOF"));
        if (cause === "aborted") throw new Error("aborted");
        if (cause === "timeout") throw new Error(`timeout:${timeout}`);

        return {
          exitCode: code ?? (child.signalCode ? 128 + constants.signals[child.signalCode] : 1)
        };
      } finally {
        onEnd({ cause, signal: child.signalCode });
        if (stopError && !state.exited) child.unref();
        child.stdout.destroy();
        child.stderr.destroy();
        child.stdin?.destroy();
      }
    }
  };
}
