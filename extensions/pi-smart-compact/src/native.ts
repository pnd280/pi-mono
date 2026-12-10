import { AgentSession } from "@earendil-works/pi-coding-agent";
import { OwnedHooks } from "@pi-mono/libs/owned-hooks";

import {
  assertCompatible,
  type DefaultCompaction,
  type NativeHooks,
  type NativeSession
} from "./compatibility.ts";
import { compactionResultType, describeOutcome, runRequestedCompaction } from "./outcome.ts";
import {
  summarizeWithOverrides,
  withCompactionInstructions,
  type CompactionModelOptions
} from "./summarize.ts";
import type { SummaryModelEntry } from "./summary-model-entry.ts";

function combineInstructions(additional: string | undefined, requested: string | undefined) {
  if (!additional) return requested;

  return requested ? `${additional}\n\n${requested}` : additional;
}

type Registration = {
  active: boolean;
  selection: CompactionModelOptions | undefined;
  onSummarized: (entry: SummaryModelEntry) => void;
  clearSummary?: (() => void) | undefined;
  pending?: { instructions?: string | undefined; signal?: AbortSignal | undefined } | undefined;
};

const hookNames = [
  "_compactBeforeNextAssistantResponse",
  "_runDefaultCompaction",
  "_runAutoCompaction",
  "compact"
] as const satisfies readonly (keyof NativeHooks)[];

type Patch = {
  original: NativeHooks["_compactBeforeNextAssistantResponse"];
  wrapper: NativeHooks["_compactBeforeNextAssistantResponse"];
  originalSummary: NativeHooks["_runDefaultCompaction"];
  summaryWrapper: NativeHooks["_runDefaultCompaction"];
  originalAuto: NativeHooks["_runAutoCompaction"];
  autoWrapper: NativeHooks["_runAutoCompaction"];
  originalManual: NativeHooks["compact"];
  manualWrapper: NativeHooks["compact"];
  hooks: OwnedHooks;
  registrations: Map<object, Registration>;
};

const patchKey = Symbol.for("pi-smart-compact.native.v4");

type Prototype = NativeHooks & { [patchKey]?: Patch };

function hasCompactionMethods(value: object): value is Prototype {
  return hookNames.every((name) => typeof Reflect.get(value, name) === "function");
}

function classifySummary(
  session: NativeSession,
  args: Parameters<DefaultCompaction>,
  config: CompactionModelOptions["config"] | undefined
) {
  const [reason, signal] = [args[4], args[3]];
  let trigger: SummaryModelEntry["trigger"] | undefined;

  if (reason === "manual" && signal === session._compactionAbortController?.signal)
    trigger = "manual";
  else if (signal === session._autoCompactionAbortController?.signal)
    trigger = reason === "manual" ? "tool" : reason;

  const routed =
    trigger === "tool" ||
    (trigger !== undefined && (trigger === "manual" ? config?.applyToManual : config?.applyToAuto));

  return { trigger, routed };
}

function recordSummaryBeforeCompaction(
  session: NativeSession,
  registration: Registration,
  signal: AbortSignal,
  entry: SummaryModelEntry
) {
  if (signal.aborted) return;
  registration.clearSummary?.();
  const manager = session.sessionManager;
  // oxlint-disable-next-line typescript/unbound-method
  const append = manager.appendCompaction;
  const hooks = new OwnedHooks();
  let active = true;
  const unsubscribe = session.subscribe((event) => {
    if (event.type === "compaction_end") clear();
  });

  const clear = () => {
    active = false;
    unsubscribe();
    signal.removeEventListener("abort", clear);
    hooks.restore();
    if (registration.clearSummary === clear) registration.clearSummary = undefined;
  };

  registration.clearSummary = clear;
  signal.addEventListener("abort", clear, { once: true });

  try {
    hooks.replace(manager, "appendCompaction", function (this: typeof manager, ...args) {
      if (!active) return append.apply(this, args);

      clear();
      if (registration.active && !signal.aborted) registration.onSummarized(entry);

      return append.apply(this, args);
    });
  } catch (error) {
    clear();
    throw error;
  }
}

function install(prototype: Prototype, originals: NativeHooks): Patch {
  const registrations = new Map<object, Registration>();
  const hooks = new OwnedHooks();
  const additional = (session: NativeSession) =>
    registrations.get(session.sessionManager)?.selection?.config.instructions;

  const wrappers: NativeHooks = {
    async _compactBeforeNextAssistantResponse(context) {
      const registration = registrations.get(this.sessionManager);
      const request = registration?.pending;
      if (!registration || !request)
        return originals._compactBeforeNextAssistantResponse.call(this, context);
      registration.pending = undefined;
      if (request.signal?.aborted || this._agentRunAbortRequested) return context;

      const outcome = await runRequestedCompaction(
        this,
        combineInstructions(registration.selection?.config.instructions, request.instructions)
      );

      if (registration.active && outcome.status !== "completed") {
        this._appendCustomMessage({
          role: "custom",
          customType: compactionResultType,
          content: describeOutcome(outcome),
          display: true,
          details: outcome,
          timestamp: Date.now()
        });
      }

      return { ...context, messages: this.sessionManager.buildSessionProjection().messages };
    },
    async _runDefaultCompaction(this: NativeSession, ...args) {
      const registration = registrations.get(this.sessionManager);
      const selection = registration?.selection;
      const { trigger, routed } = classifySummary(this, args, selection?.config);

      const { result, selection: summarySelection } = await summarizeWithOverrides(
        this,
        originals._runDefaultCompaction.bind(this),
        args,
        routed ? selection : undefined
      );

      if (registration?.active && trigger !== undefined)
        recordSummaryBeforeCompaction(this, registration, args[3], {
          ...summarySelection,
          trigger
        });

      return result;
    },
    _runAutoCompaction(this: NativeSession, reason, willRetry) {
      const instructions = additional(this);
      const run = () => originals._runAutoCompaction.call(this, reason, willRetry);

      return reason !== "manual" && instructions
        ? withCompactionInstructions(this, instructions, reason, run)
        : run();
    },
    compact(this: NativeSession, instructions) {
      return originals.compact.call(this, combineInstructions(additional(this), instructions));
    }
  };
  const patch: Patch = {
    original: originals._compactBeforeNextAssistantResponse,
    wrapper: wrappers._compactBeforeNextAssistantResponse,
    originalSummary: originals._runDefaultCompaction,
    summaryWrapper: wrappers._runDefaultCompaction,
    originalAuto: originals._runAutoCompaction,
    autoWrapper: wrappers._runAutoCompaction,
    originalManual: originals.compact,
    manualWrapper: wrappers.compact,
    hooks,
    registrations
  };

  try {
    for (const name of hookNames) hooks.replace(prototype, name, wrappers[name]);
    prototype[patchKey] = patch;
  } catch (error) {
    hooks.restore();
    throw error;
  }

  return patch;
}

export function bindNativeCompaction(
  manager: object,
  onSummarized: (entry: SummaryModelEntry) => void,
  selection?: CompactionModelOptions
) {
  const prototype: object = AgentSession.prototype;
  if (!hasCompactionMethods(prototype))
    throw new Error("pi-smart-compact: missing native compaction boundary.");
  const existing = prototype[patchKey];
  const originals: NativeHooks = {
    _compactBeforeNextAssistantResponse:
      existing?.original ?? prototype._compactBeforeNextAssistantResponse,
    _runDefaultCompaction: existing?.originalSummary ?? prototype._runDefaultCompaction,
    _runAutoCompaction: existing?.originalAuto ?? prototype._runAutoCompaction,
    // oxlint-disable-next-line typescript/unbound-method
    compact: existing?.originalManual ?? prototype.compact
  };
  assertCompatible(prototype, originals);

  if (
    existing &&
    (prototype._compactBeforeNextAssistantResponse !== existing.wrapper ||
      prototype._runDefaultCompaction !== existing.summaryWrapper ||
      prototype._runAutoCompaction !== existing.autoWrapper ||
      prototype.compact !== existing.manualWrapper)
  )
    throw new Error("pi-smart-compact: another extension replaced the compaction boundary.");

  const patch = existing ?? install(prototype, originals);
  const registration: Registration = { active: true, selection, onSummarized };
  patch.registrations.set(manager, registration);

  return {
    request(instructions?: string, signal?: AbortSignal) {
      registration.pending = { instructions, signal };
    },
    clear() {
      registration.pending = undefined;
    },
    dispose() {
      if (!registration.active) return;
      registration.active = false;
      registration.pending = undefined;
      registration.clearSummary?.();
      patch.registrations.delete(manager);

      if (patch.registrations.size === 0) {
        patch.hooks.restore();
        if (prototype[patchKey] === patch) delete prototype[patchKey];
      }
    }
  };
}
