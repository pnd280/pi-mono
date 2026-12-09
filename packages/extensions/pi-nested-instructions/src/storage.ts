import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import path from "node:path";

export const instructionNames: readonly string[] = [
  "AGENTS.override.md",
  "AGENTS.md",
  "AGENTS.MD",
  "CLAUDE.md",
  "CLAUDE.MD"
];

export async function stampInstruction(file: string): Promise<string | undefined> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return undefined;
    await access(file, constants.R_OK);

    return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(":");
  } catch {
    return undefined;
  }
}

async function readInstruction(file: string): Promise<string> {
  return (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
}

type Selection = {
  path: string;
  content?: string;
};

export async function selectInstruction(
  directory: string,
  suppress: (file: string, stamp: string) => boolean
): Promise<Selection | undefined> {
  for (const name of instructionNames) {
    const file = path.join(directory, name);

    try {
      const stamp = await stampInstruction(file);
      if (stamp === undefined) continue;
      if (suppress(file, stamp)) return { path: file };

      return { path: file, content: await readInstruction(file) };
    } catch {}
  }

  return undefined;
}
