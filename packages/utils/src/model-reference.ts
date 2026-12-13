import { z } from "zod";

const VIRTUAL_MODEL_API = "pi-virtual";

export function isVirtualModel(model: { api: string }): boolean {
  return model.api === VIRTUAL_MODEL_API;
}

const referencePattern = /^[^/\s]+\/\S+$/u;

export const modelReferenceSchema = z.string().trim().regex(referencePattern);

export function findModelReference<M>(
  registry: { find(provider: string, id: string): M | undefined },
  reference: string
): M | undefined {
  const slash = reference.indexOf("/");

  return registry.find(reference.slice(0, slash), reference.slice(slash + 1));
}
