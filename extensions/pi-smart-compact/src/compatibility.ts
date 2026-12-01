import type { Api, Model } from "@earendil-works/pi-ai";
import {
  compact,
  VERSION,
  type AgentSession,
  type SessionBeforeCompactEvent
} from "@earendil-works/pi-coding-agent";
import { inspectedSource } from "@pi-mono/libs/owned-hooks";

/** Pi does not export its virtual-model predicate from the public entry point. */
export const virtualModelApi = "pi-virtual";

export type ContextSnapshot = { messages: AgentSession["agent"]["state"]["messages"] };

type CompactArgs = Parameters<typeof compact>;

export type DefaultCompaction = (
  preparation: CompactArgs[0],
  model: Model<Api>,
  instructions: CompactArgs[4],
  signal: AbortSignal,
  reason: SessionBeforeCompactEvent["reason"]
) => ReturnType<typeof compact>;

export type NativeSession = Pick<
  AgentSession,
  | "agent"
  | "sessionManager"
  | "settingsManager"
  | "modelRuntime"
  | "model"
  | "thinkingLevel"
  | "subscribe"
  | "extensionRunner"
> & {
  _appendCustomMessage(
    message: Extract<ContextSnapshot["messages"][number], { role: "custom" }>
  ): void;
  _agentRunAbortRequested: boolean;
  _autoCompactionAbortController: AbortController | undefined;
  _compactionAbortController: AbortController | undefined;
  _runDefaultCompaction: DefaultCompaction;
  /** The inspected runtime forwards manual unchanged, despite its narrower declaration. */
  _runAutoCompaction(
    reason: SessionBeforeCompactEvent["reason"],
    willRetry: boolean
  ): Promise<boolean>;
};

export type Prepare = (this: NativeSession, context: ContextSnapshot) => Promise<ContextSnapshot>;

export type AutoCompaction = NativeSession["_runAutoCompaction"];

export type ManualCompaction = AgentSession["compact"];

export const inspectedPiVersion = "1.7.0";

/** Complete records for the reviewed API modules and installed bundled CLI, respectively. Never learn fingerprints from the running host: an unknown implementation must fail closed. */
export const inspectedFingerprints: readonly Readonly<Record<string, string>>[] = [
  {
    _compactBeforeNextAssistantResponse:
      "aaffb7a932c8ec50b67bb2f42d94d2295d37b431850fe4a9dbf2c3299f6318ca",
    _runAutoCompaction: "f07bf873ed393f9345176b24ad80e21c123220df5bf60c0aecbf7e406ccbdf35",
    _runDefaultCompaction: "97f694b93ba4c9aa53b9026a24e3177c4958fce2f55a48bd3b92d0b1dcff170c",
    _appendCustomMessage: "8611e9601816d650052ec466bd47ea61705c5fcb0f4e9a1cf462a0136afc4f0f",
    compact: "f43225962d63c637a54dfcf34866c23890df585ff36eb30aaa3321b263cb98cd",
    manualCompact: "eca2d26b71753ef8f3713f18e8d29ee3af99fc797bfd3c6df0ba0b4ac4b9f8ff"
  },
  {
    _compactBeforeNextAssistantResponse:
      "cb734ece36840ccb1a02c63471ccd1bd8eb893c195329da7a73053f012212a7e",
    _runAutoCompaction: "c079a7e16d747f8429eb7de3c709a730630367012a2eadeff036a1ae03a15d9e",
    _runDefaultCompaction: "be1bfc56c9becc10cfd7a878b3592199c70119776f1978eca5f0aafb4da7ccd7",
    _appendCustomMessage: "7962902b977b66315b1bf64b4c695322117728bf9701116b46f59848eebcb296",
    compact: "5b1cadee684de9f19286fba081630eefcc0841b5c02e35d6791012dda219a2e9",
    manualCompact: "88bcbdb42742d6dc8da5b29c2e62928fd9215986741d4c80b00cd90fe596ca37"
  }
];

/** Each method is the unpatched original that the fingerprints must match. */
export function assertCompatible(
  prototype: object,
  {
    prepare,
    summarize,
    automatic,
    manual
  }: { prepare: unknown; summarize: unknown; automatic: unknown; manual: unknown }
): void {
  const actual: Record<string, unknown> = {
    _compactBeforeNextAssistantResponse: prepare,
    _runAutoCompaction: automatic,
    _runDefaultCompaction: summarize,
    _appendCustomMessage: Reflect.get(prototype, "_appendCustomMessage"),
    compact,
    manualCompact: manual
  };
  const inspected = inspectedFingerprints.some((expected) =>
    Object.entries(expected).every(([key, hash]) => inspectedSource(actual[key], new Set([hash])))
  );

  if (VERSION !== inspectedPiVersion || !inspected) {
    throw new Error(
      `pi-smart-compact: requires the inspected Pi ${inspectedPiVersion} compaction implementation; unsupported version or conflicting runtime patch.`
    );
  }
}
