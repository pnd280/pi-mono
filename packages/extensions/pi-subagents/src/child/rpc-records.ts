import type {
  ExtensionError,
  JsonAgentSessionEvent,
  RpcExtensionUIRequest,
  RpcResponse
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { matches, messageSchema, toolCallSchema, usageSchema } from "../history/entry-schema.ts";

export type RpcExtensionError = { type: "extension_error" } & Pick<
  ExtensionError,
  "extensionPath" | "event" | "error"
>;

export type RpcNotify = {
  type: "extension_ui_request";
  id: string;
  method: "notify";
  message?: unknown;
  notifyType?: unknown;
};

export type RpcUIRequest = Exclude<RpcExtensionUIRequest, { method: "notify" }> | RpcNotify;

export type RpcRecord = RpcResponse | RpcUIRequest | RpcExtensionError | JsonAgentSessionEvent;

type PromptDisposition = Extract<
  RpcResponse,
  { success: true; command: "prompt" }
>["data"]["disposition"];

const promptDispositions = {
  handled: "handled",
  queued: "queued",
  started: "started"
} as const satisfies { [Disposition in PromptDisposition]: Disposition };

const responseData = {
  prompt: z.looseObject({ disposition: z.enum(promptDispositions) }),
  get_state: z.looseObject({
    sessionFile: z.string().optional(),
    sessionId: z.string(),
    model: z.looseObject({ provider: z.string(), id: z.string() }).optional(),
    thinkingLevel: z.string()
  }),
  get_commands: z.looseObject({
    commands: z.array(z.looseObject({ source: z.string(), name: z.string() }))
  }),
  get_session_stats: z.looseObject({
    tokens: z.looseObject({
      input: z.number(),
      output: z.number(),
      cacheRead: z.number(),
      cacheWrite: z.number(),
      total: z.number()
    }),
    cost: z.number(),
    contextUsage: z
      .looseObject({ tokens: z.number().nullable(), contextWindow: z.number() })
      .optional()
  })
};

const responseSchema = z
  .looseObject({
    id: z.string().optional(),
    command: z.string(),
    success: z.boolean(),
    data: z.unknown().optional(),
    error: z.unknown().optional()
  })
  .refine((response) =>
    response.success
      ? matches(response.data, response.command, responseData)
      : typeof response.error === "string"
  );

const title = z.string();
const timeout = z.number().optional();

const uiRequestSchema = z.looseObject({ id: z.string(), method: z.string() }).refine((request) =>
  matches(request, request.method, {
    setStatus: z.looseObject({ statusKey: z.string(), statusText: z.string().optional() }),
    select: z.looseObject({ title, options: z.array(z.string()), timeout }),
    confirm: z.looseObject({ title, message: z.string(), timeout }),
    input: z.looseObject({ title, placeholder: z.string().optional(), timeout }),
    editor: z.looseObject({ title, prefill: z.string().optional() })
  })
);

const index = z.number().int().nonnegative();
const delta = z.looseObject({ contentIndex: index, delta: z.string() });
const ended = z.looseObject({ contentIndex: index, content: z.string() });
const started = z.looseObject({ contentIndex: index });

const updateSchema = z.looseObject({ type: z.string() }).refine((update) =>
  matches(update, update.type, {
    text_start: started,
    text_delta: delta,
    text_end: ended,
    thinking_start: started,
    thinking_delta: delta,
    thinking_end: ended,
    toolcall_start: z.looseObject({ contentIndex: index, id: z.string(), toolName: z.string() }),
    toolcall_delta: delta,
    toolcall_end: z.looseObject({ contentIndex: index, toolCall: toolCallSchema })
  })
);

const message = z.looseObject({ message: messageSchema });

const eventTypes = {
  message_start: message,
  message_end: message,
  message_update: z.looseObject({ usage: usageSchema, assistantMessageEvent: updateSchema }),
  tool_execution_start: z.looseObject({ toolCallId: z.string(), toolName: z.string() }),
  tool_execution_update: z.looseObject({ toolCallId: z.string() }),
  tool_execution_end: z.looseObject({
    toolCallId: z.string(),
    isError: z.boolean(),
    durationMs: z.number().optional()
  }),
  thinking_level_changed: z.looseObject({ level: z.string() }),
  entry_appended: z.looseObject({
    entry: z.looseObject({ type: z.string() }).refine((entry) =>
      matches(entry, entry.type, {
        usage: z.looseObject({ usage: usageSchema }),
        custom: z.looseObject({ customType: z.string() })
      })
    )
  })
};

const recordSchema = z
  .looseObject({ type: z.string(), parentToolCallId: z.string().optional() })
  .refine((record) =>
    matches(record, record.type, {
      response: responseSchema,
      extension_ui_request: uiRequestSchema,
      extension_error: z.looseObject({
        extensionPath: z.string(),
        event: z.string(),
        error: z.string()
      }),
      ...eventTypes
    })
  );

export function isRpcRecord(value: unknown): value is RpcRecord {
  return recordSchema.safeParse(value).success;
}
