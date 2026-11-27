import { describe, expect, it } from "vite-plus/test";

import { findModelReference, modelReferenceSchema } from "./model-reference.ts";

describe("model references", () => {
  it("trims settings and keeps slashes in the model ID", () => {
    expect(modelReferenceSchema.parse("  openrouter/anthropic/claude-sonnet \n")).toBe(
      "openrouter/anthropic/claude-sonnet"
    );
    const registry = { find: (provider: string, id: string) => ({ provider, id }) };
    expect(findModelReference(registry, "openrouter/anthropic/claude-sonnet")).toStrictEqual({
      provider: "openrouter",
      id: "anthropic/claude-sonnet"
    });
  });

  it.each(["gpt-5", "/gpt-5", "openai/"])(
    "rejects %j without a provider and model ID",
    (reference) => {
      expect(modelReferenceSchema.safeParse(reference).success).toBe(false);
    }
  );
});
