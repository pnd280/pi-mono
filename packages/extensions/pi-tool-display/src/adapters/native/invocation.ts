import { z } from "zod";

const filePathSchema = z.object({ path: z.string().min(1) });

export function nativeFilePath(args: unknown): string | undefined {
  return filePathSchema.safeParse(args).data?.path;
}
