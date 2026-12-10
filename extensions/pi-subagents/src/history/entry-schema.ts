import type {
  CompactionEntry,
  ContextEditEntry,
  SessionEntry
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";

export function matches(
  value: unknown,
  tag: string,
  variants: Readonly<Partial<Record<string, z.ZodType>>>
): boolean {
  const schema = Object.hasOwn(variants, tag) ? variants[tag] : undefined;

  return schema?.safeParse(value).success ?? true;
}

export const usageSchema = z.looseObject({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  cost: z.looseObject({ total: z.number() })
});

export const toolCallSchema = z.looseObject({ id: z.string(), name: z.string() });

const blockVariants = {
  text: z.looseObject({ text: z.string() }),
  thinking: z.looseObject({ thinking: z.string() }),
  toolCall: toolCallSchema
};

const blocks = z.array(
  z.looseObject({ type: z.string() }).refine((block) => matches(block, block.type, blockVariants))
);

const content = z.union([z.string(), blocks]);

const roles = {
  user: z.looseObject({ content }),
  assistant: z.looseObject({
    content: blocks,
    provider: z.string(),
    model: z.string(),
    responseModel: z.string().optional(),
    thinkingLevel: z.string().optional(),
    usage: usageSchema,
    stopReason: z.string(),
    errorMessage: z.string().optional(),
    timestamp: z.number()
  }),
  toolResult: z.looseObject({
    toolCallId: z.string(),
    content: blocks,
    isError: z.boolean(),
    usage: usageSchema.optional(),
    durationMs: z.number().optional()
  }),
  bashExecution: z.looseObject({
    command: z.string(),
    output: z.string(),
    fullOutputPath: z.string().optional(),
    fullOutputError: z.string().optional()
  }),
  custom: z.looseObject({ customType: z.string(), content }),
  compactionSummary: z.looseObject({ summary: z.string() }),
  branchSummary: z.looseObject({ summary: z.string() })
};

export const messageSchema = z
  .looseObject({ role: z.string() })
  .refine((message) => matches(message, message.role, roles));

const entryTypes = {
  message: z.looseObject({ message: messageSchema }),
  custom: z.looseObject({ customType: z.string() }),
  custom_message: z.looseObject({ customType: z.string(), content }),
  usage: z.looseObject({ usage: usageSchema }),
  compaction: z.looseObject({
    summary: z.string(),
    firstKeptEntryId: z.string(),
    tokensBefore: z.number(),
    usage: usageSchema.optional()
  }) satisfies z.ZodType<Pick<CompactionEntry, "summary" | "firstKeptEntryId" | "tokensBefore">>,
  branch_summary: z.looseObject({ summary: z.string(), usage: usageSchema.optional() }),
  context_edit: z.looseObject({
    targetId: z.string(),
    replacement: z.looseObject({ content }).nullable()
  }) satisfies z.ZodType<Pick<ContextEditEntry, "targetId">>
};

const entrySchema = z
  .looseObject({
    type: z.string().min(1),
    id: z.string().min(1),
    parentId: z.string().min(1).nullable()
  })
  .refine((entry) => matches(entry, entry.type, entryTypes));

export function isSessionEntry(value: unknown): value is SessionEntry {
  return entrySchema.safeParse(value).success;
}
