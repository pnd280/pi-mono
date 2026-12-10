import {
  createBashToolDefinition,
  createLocalBashOperations,
  createLocalPowerShellOperations,
  createPowerShellToolDefinition,
  type BashOperations,
  type ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { OutputBuffer, type OutputBufferOptions } from "@pi-mono/libs/output-buffer";
import { joinOutputText, outputOmission, type OutputText } from "@pi-mono/utils/output-text";

import type { DisplayFact, NativeSettings, NestedFact, Outcome } from "../contracts.ts";
import { changedLines, mutationChange, OBSERVATION_BYTES } from "../diff.ts";
import type { MutationSink } from "../file-mutations/index.ts";
import { record } from "../values.ts";

export type ObservationSink = {
  started(): void;
  fact(fact: DisplayFact): void;
  preview(output: OutputText): void;
};

const ignoreFailure = <T>(action: () => T): T | undefined => {
  try {
    return action();
  } catch {
    return undefined;
  }
};

const PREVIEW_UPDATE_INTERVAL_MS = 100;

const liveOutputOptions = {
  maxBytes: 1024 * 1024,
  edgeLines: 50,
  lineBytes: 10_280,
  formatOmission: ({ count, unit }) =>
    joinOutputText([
      ...(unit === "bytes" ? ["\x1b[0m"] : []),
      outputOmission(`… ${count} ${unit} omitted …`)
    ])
} satisfies OutputBufferOptions;

function previewPublisher(buffer: OutputBuffer, publish: (output: OutputText) => void) {
  let dirty = false;
  let lastPublished = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (!dirty) return;
    dirty = false;
    lastPublished = performance.now();
    ignoreFailure(() => publish(buffer.snapshot()));
  };

  const schedule = () => {
    dirty = true;
    const delay = PREVIEW_UPDATE_INTERVAL_MS - (performance.now() - lastPublished);
    if (delay <= 0) flush();
    else if (!timer)
      timer = setTimeout(() => {
        timer = undefined;
        flush();
      }, delay);
  };

  return {
    append(data: Buffer) {
      buffer.append(data);
      schedule();
    },
    finish() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      buffer.finish();
      dirty = true;
      flush();
    }
  };
}

export function displayMutationSink(observer: ObservationSink, name: string): MutationSink {
  return {
    maxSourceBytes: OBSERVATION_BYTES,
    started: () => observer.started(),
    async completed(mutation) {
      const change = async () => observer.fact(await mutationChange(mutation));
      if (name === "write") await change();
      observer.fact({ kind: "operation", outcome: mutation.outcome });
      if (name === "edit") await change();
    }
  };
}

export function nestedMutationSink(report: (fact: NestedFact) => void): MutationSink {
  return {
    maxSourceBytes: OBSERVATION_BYTES,
    async completed(mutation) {
      const { path } = mutation;
      if (mutation.outcome === "failure") return report({ path });
      const change = await mutationChange(mutation);
      const lines = changedLines(undefined, change);
      report({
        path,
        created: change.change === "creation",
        applied: true,
        ...(lines ? { lines } : {})
      });
    }
  };
}

export function observeNativeDefinition(
  original: ToolDefinition,
  settings: NativeSettings,
  begin: (id: string) => ObservationSink | undefined
): ToolDefinition {
  return {
    ...original,
    async execute(id, args, signal, onUpdate, context) {
      const observer = ignoreFailure(() => begin(id));
      if (!observer) return original.execute(id, args, signal, onUpdate, context);
      const fact = (value: DisplayFact) => ignoreFailure(() => observer.fact(value));
      const local =
        original.name === "bash"
          ? createLocalBashOperations(settings.shellPath ? { shellPath: settings.shellPath } : {})
          : createLocalPowerShellOperations();
      const buffer = new OutputBuffer(liveOutputOptions);
      const previews = previewPublisher(buffer, (value) => observer.preview(value));
      const operations: BashOperations = {
        async exec(command, cwd, options) {
          ignoreFailure(() => observer.started());

          try {
            const result = await local.exec(command, cwd, {
              ...options,
              onData(data) {
                options.onData(data);
                previews.append(data);
              }
            });
            let outcome: Outcome = "failure";
            if (result.exitCode === null) outcome = "unavailable";
            else if (result.exitCode === 0) outcome = "success";
            fact({ kind: "operation", outcome, exitCode: result.exitCode });

            return result;
          } catch (error) {
            const aborted = error instanceof Error && error.message === "aborted";
            const timedOut =
              error instanceof Error && error.message === `timeout:${options.timeout}`;
            fact({
              kind: "operation",
              outcome: aborted ? "cancelled" : "failure",
              ...(timedOut ? { timedOut: true } : {})
            });
            throw error;
          } finally {
            previews.finish();
          }
        }
      };
      const definition: Pick<ToolDefinition, "execute"> =
        original.name === "bash"
          ? createBashToolDefinition(settings.cwd, {
              operations,
              ...(settings.shellPath ? { shellPath: settings.shellPath } : {}),
              ...(settings.commandPrefix ? { commandPrefix: settings.commandPrefix } : {})
            })
          : createPowerShellToolDefinition(settings.cwd, { operations });

      let savedPath: string | undefined;

      const update: NonNullable<typeof onUpdate> = (value) => {
        const details = record(value.details);
        if (typeof details.fullOutputPath === "string") savedPath = details.fullOutputPath;
        else if (typeof details.fullOutputError === "string") savedPath = undefined;
        onUpdate?.(value);
      };

      try {
        const result = await definition.execute(
          id,
          args,
          signal,
          onUpdate ? update : undefined,
          context
        );
        const details = record(result.details);
        if (details.fullOutputPath === savedPath || typeof details.fullOutputError === "string")
          savedPath = undefined;

        return result;
      } finally {
        if (savedPath) fact({ kind: "saved-output", path: savedPath });
      }
    }
  };
}
