import { z } from "zod";

import type { InvocationPart, ToolFamily } from "../../contracts.ts";
import { invocationParts } from "../../invocation.ts";

export function normalizeNativePathSpaces(path: string): string {
  return path.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
}

const filePathSchema = z.object({
  path: z.string().min(1).transform(normalizeNativePathSpaces)
});

export function nativeFilePath(args: unknown): string | undefined {
  return filePathSchema.safeParse(args).data?.path;
}

export function nativeInvocationParts(
  name: string,
  args: unknown,
  family: ToolFamily
): InvocationPart[] {
  return invocationParts(name, args, family).map((part) =>
    part.kind === "path" ? { ...part, text: normalizeNativePathSpaces(part.text) } : part
  );
}
