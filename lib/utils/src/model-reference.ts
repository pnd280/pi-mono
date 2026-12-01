import { z } from "zod";

const referencePattern = /^[^/\s]+\/\S+$/u;

/** A trimmed `provider/model-id` setting; the model ID may contain slashes. */
export const modelReferenceSchema = z.string().trim().regex(referencePattern);

/** Look up a reference that `modelReferenceSchema` accepted; it splits at the first slash. */
export function findModelReference<M>(
  registry: { find(provider: string, id: string): M | undefined },
  reference: string
): M | undefined {
  const slash = reference.indexOf("/");

  return registry.find(reference.slice(0, slash), reference.slice(slash + 1));
}
