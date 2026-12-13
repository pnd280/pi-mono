import { readFile } from "node:fs/promises";
import { dirname } from "node:path";

import { stripFrontmatter, type SlashCommandInfo } from "@earendil-works/pi-coding-agent";

const blockStart = '\n\n<skill name="';

export async function removeT3SkillSuffix(
  text: string,
  commands: SlashCommandInfo[]
): Promise<string> {
  if (!text.includes(blockStart)) return text;

  const bodies = new Map<string, Promise<string | undefined>>();

  const readBody = (path: string) => {
    const body =
      bodies.get(path) ??
      readFile(path, "utf8")
        .then((content) => stripFrontmatter(content).trim())
        .catch(() => undefined);
    bodies.set(path, body);

    return body;
  };

  const suffixFor = async (prompt: string) => {
    const nativeSkill = /^\/skill:([^ ]+)(?: |$)/u.exec(prompt)?.[1];
    const seen = new Set<string>(nativeSkill === undefined ? [] : [nativeSkill]);
    const blocks: string[] = [];

    for (const match of prompt.matchAll(/(^|\s)\$(\S+)(?=\s|$)/gu)) {
      const name = match[2];
      if (name === undefined || seen.has(name)) continue;

      const command = commands.find(
        (candidate) => candidate.source === "skill" && candidate.name === `skill:${name}`
      );
      if (command === undefined) continue;

      seen.add(name);
      const path = command.sourceInfo.path;
      const body = await readBody(path);
      if (body === undefined) continue;

      blocks.push(
        `<skill name="${name}" location="${path}">\nReferences are relative to ${dirname(path)}.\n\n${body}\n</skill>`
      );
    }

    return blocks.length === 0 ? undefined : `\n\n${blocks.join("\n\n")}`;
  };

  for (let at = text.lastIndexOf(blockStart); at > 0; at = text.lastIndexOf(blockStart, at - 1)) {
    const prompt = text.slice(0, at);
    if ((await suffixFor(prompt)) === text.slice(at)) return prompt;
  }

  return text;
}
