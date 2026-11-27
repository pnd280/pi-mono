import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
  type Api,
  type Model
} from "@earendil-works/pi-ai";
// Pi compares the session stream with this export of the same entry.
import { streamSimple } from "@earendil-works/pi-ai/compat";
import {
  convertToLlm,
  type ExtensionRunner,
  type ModelRegistry
} from "@earendil-works/pi-coding-agent";
import { OwnedHooks } from "@pi-mono/libs/owned-hooks";
import { findModelReference } from "@pi-mono/utils/model-reference";

import {
  virtualModelApi,
  type AutoCompaction,
  type DefaultCompaction,
  type NativeSession
} from "./compatibility.ts";
import { selectRule, type CompactConfig } from "./config.ts";
import type { SummaryModelEntry } from "./summary-model-entry.ts";

export type CompactionModelOptions = {
  config: CompactConfig;
  registry: Pick<ModelRegistry, "find" | "streamSimple">;
};

/**
 * The summary model and its effective thinking level, shared by the `compact` acknowledgement, the request, and the saved entry. The model is undefined when the rule's configured model is unavailable; the attempt reports that failure. An explicit level is kept as configured, and the attempt rejects it when unsupported. An inherited level is `off` for a model without reasoning, and a configured physical model clamps it to its supported levels.
 */
export function selectSummaryModel<M extends Model<Api>>(
  rule: ReturnType<typeof selectRule>,
  registry: CompactionModelOptions["registry"] | undefined,
  conversation: { model: M; thinkingLevel: SummaryModelEntry["thinkingLevel"] }
) {
  const reference = rule?.model;
  const configured = reference !== undefined;
  const model = configured
    ? registry && findModelReference(registry, reference)
    : conversation.model;
  let thinkingLevel: SummaryModelEntry["thinkingLevel"] =
    rule?.thinkingLevel ?? conversation.thinkingLevel;

  if (model && rule?.thinkingLevel === undefined) {
    if (!model.reasoning) thinkingLevel = "off";
    else if (configured && model.api !== virtualModelApi)
      thinkingLevel = clampThinkingLevel(model, thinkingLevel);
  }

  return { model, thinkingLevel };
}

export async function summarizeWithOverrides(
  session: NativeSession,
  summarize: DefaultCompaction,
  args: Readonly<Parameters<DefaultCompaction>>,
  overrides: CompactionModelOptions | undefined
): Promise<{
  result: Awaited<ReturnType<DefaultCompaction>>;
  selection: Pick<SummaryModelEntry, "model" | "thinkingLevel">;
}> {
  // Rules match the conversation model, including a virtual model's own ID.
  const rule = overrides && selectRule(overrides.config, args[1]);
  const reference = rule?.model;
  const inputThinkingLevel = rule?.thinkingLevel;
  const { model: selectedModel, thinkingLevel } = selectSummaryModel(rule, overrides?.registry, {
    model: args[1],
    thinkingLevel: session.thinkingLevel
  });

  if (!selectedModel)
    throw new Error(
      "The configured compaction model is unavailable. Check ext.pi-smart-compact.rules."
    );

  if (
    inputThinkingLevel !== undefined &&
    !getSupportedThinkingLevels(selectedModel).includes(inputThinkingLevel)
  )
    throw new Error("The configured thinkingLevel is unsupported by the compaction model.");

  // Snapshot selection before routing or generation can change session thinking. Virtual routing owns the physical request, not the persisted selected identity.
  const selection = {
    model: `${selectedModel.provider}/${selectedModel.id}`,
    thinkingLevel
  } satisfies Pick<SummaryModelEntry, "model" | "thinkingLevel">;
  if (reference === undefined && inputThinkingLevel === undefined)
    return { result: await summarize(...args), selection };

  let requestModel = selectedModel;
  // A physical model gets the selected level; the router owns a virtual model's level unless one is configured.
  let requestThinkingLevel =
    requestModel.api === virtualModelApi ? inputThinkingLevel : thinkingLevel;

  if (inputThinkingLevel !== undefined && requestModel.api === virtualModelApi) {
    // Apply the selected level to routing; the router owns the physical level.
    const route = await session.modelRuntime.resolveModel(
      requestModel,
      convertToLlm(session.agent.state.messages),
      { reason: "direct", thinkingLevel: inputThinkingLevel, signal: args[3] }
    );
    requestModel = route.model;
    requestThinkingLevel = route.thinkingLevel;
  }

  const hooks = new OwnedHooks();
  const stream = session.agent.streamFunction;
  let active = true;

  try {
    hooks.replace(session.agent, "streamFunction", (model, context, options) => {
      if (!active || options?.signal !== args[3]) return stream(model, context, options);
      const configured = { ...options };

      if (requestThinkingLevel !== undefined) {
        delete configured.reasoning;
        if (requestThinkingLevel !== "off") configured.reasoning = requestThinkingLevel;
      }

      if (overrides && reference !== undefined) {
        // The registry owns request-time auth. Never carry session credentials, headers, or environment into the configured provider request.
        delete configured.apiKey;
        delete configured.headers;
        delete configured.env;
        // Registry calls bypass the native session stream's request defaults. Preserve its network policy without borrowing conversation credentials.
        const settings = session.settingsManager;
        const retry = settings.getProviderRetrySettings();
        const idleTimeout = settings.getHttpIdleTimeoutMs();
        const websocketTimeout = settings.getWebSocketConnectTimeoutMs();
        configured.timeoutMs ??= retry.timeoutMs ?? (idleTimeout === 0 ? 2147483647 : idleTimeout);
        configured.maxRetryDelayMs ??= retry.maxRetryDelayMs;
        if (retry.maxRetries !== undefined) configured.maxRetries ??= retry.maxRetries;
        if (websocketTimeout !== undefined)
          configured.websocketConnectTimeoutMs ??= websocketTimeout;

        return overrides.registry.streamSimple(model, context, {
          ...configured,
          // The session stream normally dispatches this hook after provider auth. Keep that ordering without carrying over conversation headers.
          transformHeaders: (headers) =>
            active && session.extensionRunner.hasHandlers("before_provider_headers")
              ? session.extensionRunner.emitBeforeProviderHeaders(headers)
              : headers
        });
      }

      // This replacement hides the session stream's mark, so Pi pre-resolves credentials that the session stream would take as an explicit API key over a stored OAuth login. Only pi-ai's streamSimple needs them; Pi's runtime stream resolves auth itself.
      if (stream !== streamSimple) {
        delete configured.apiKey;
        delete configured.headers;
        delete configured.env;
      }

      return stream(model, context, configured);
    });

    return {
      result: await summarize(args[0], requestModel, args[2], args[3], args[4]),
      selection
    };
  } finally {
    active = false;
    hooks.restore();
  }
}

/** Supply focus to native automatic orchestration, including tool-requested attempts. */
export async function withCompactionInstructions(
  session: NativeSession,
  instructions: string | undefined,
  reason: Parameters<AutoCompaction>[0],
  run: () => Promise<boolean>
) {
  if (instructions === undefined) return run();
  const hooks = new OwnedHooks();
  const runner = session.extensionRunner;
  const emit = runner.emit.bind(runner);
  const summarize = session._runDefaultCompaction.bind(session);
  let active = true;
  const ownsRequest = (signal: AbortSignal | undefined) =>
    active && signal !== undefined && signal === session._autoCompactionAbortController?.signal;

  try {
    const configuredSummary: DefaultCompaction = (
      preparation,
      model,
      focus,
      signal,
      summaryReason
    ) =>
      summarize(
        preparation,
        model,
        summaryReason === reason && ownsRequest(signal) ? instructions : focus,
        signal,
        summaryReason
      );

    hooks.replace(session, "_runDefaultCompaction", configuredSummary);

    const focusedEmit: ExtensionRunner["emit"] = (event) => {
      if (
        event.type === "session_before_compact" &&
        event.reason === reason &&
        ownsRequest(event.signal)
      ) {
        event = { ...event, customInstructions: instructions };
      }

      return emit(event);
    };

    hooks.replace(runner, "emit", focusedEmit);

    return await run();
  } finally {
    active = false;
    hooks.restore();
  }
}
