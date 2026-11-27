import {
  calculateContextTokens,
  type ContextUsage,
  type SessionEntry,
  type SessionManager
} from "@earendil-works/pi-coding-agent";

import { contextStatusSchema, contextStatusType, type ContextStatusDetails } from "./result.ts";

type Projection = ReturnType<SessionManager["buildSessionProjection"]>;

/** The model whose response supplies Pi's usage count: the latest projected response with usage, unless a later context edit or compaction made Pi estimate instead. */
function countingModel(projection: Projection, branch: readonly SessionEntry[]) {
  const messages = projection.entries.flatMap(({ sourceEntry, messages }) =>
    messages.map((message) => ({ sourceEntry, message }))
  );

  for (let index = messages.length - 1; index >= 0; index--) {
    const projected = messages[index];
    if (projected?.message.role !== "assistant") continue;
    const { sourceEntry, message } = projected;
    if (
      message.stopReason === "aborted" ||
      message.stopReason === "error" ||
      !(calculateContextTokens(message.usage) > 0)
    )
      continue;

    const source = branch.findIndex((entry) => entry.id === sourceEntry.id);
    const invalidated = branch
      .slice(source + 1)
      .some((entry) => entry.type === "context_edit" || entry.type === "compaction");

    return !invalidated ? `${message.provider}/${message.model}` : undefined;
  }

  return undefined;
}

/** The step of the latest status since the last compaction, or 0 when its count is not comparable with the current one. */
function reportedStep(
  branch: readonly SessionEntry[],
  step: number,
  model: string,
  countedBy: string | undefined
) {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    if (entry?.type === "compaction") return 0;
    if (entry?.type !== "custom_message" || entry.customType !== contextStatusType) continue;
    const status = contextStatusSchema.safeParse(entry.details).data;

    // Tokenisers differ, so a count compares only under the same conversation model, and only on the same side of that model's first counted response. A virtual model's responses name physical models, so it is never on the counted side and keeps one step across routes.
    return status?.model === model && (status.countedBy === model) === (countedBy === model)
      ? Math.floor(status.tokens / step)
      : 0;
  }

  return 0;
}

/**
 * The status message to append when usage is past a positive `step` boundary that the branch has not reported, in the shape of a `before_agent_start` message. The text is the `context_window` result.
 */
export function contextStatus(
  session: Pick<SessionManager, "buildSessionProjection" | "getBranch">,
  usage: ContextUsage | undefined,
  model: { provider: string; id: string } | undefined,
  step: number
) {
  if (!model || !usage || usage.tokens === null || usage.percent === null) return undefined;
  const reference = `${model.provider}/${model.id}`;
  const branch = session.getBranch();
  const countedBy = countingModel(session.buildSessionProjection(), branch);
  if (Math.floor(usage.tokens / step) <= reportedStep(branch, step, reference, countedBy))
    return undefined;

  return {
    customType: contextStatusType,
    content: `Context usage: ${JSON.stringify(usage)}`,
    display: true,
    details: {
      tokens: usage.tokens,
      contextWindow: usage.contextWindow,
      percent: usage.percent,
      model: reference,
      ...(countedBy === undefined ? {} : { countedBy })
    } satisfies ContextStatusDetails
  };
}
