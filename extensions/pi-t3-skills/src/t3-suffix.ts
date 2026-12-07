import { dirname } from "node:path";

import { stripFrontmatter, type SlashCommandInfo } from "@earendil-works/pi-coding-agent";

const blockStart = '\n\n<skill name="';

type ReadSkillBody = (path: string) => Promise<string | undefined>;

async function t3SkillSuffix(
  prompt: string,
  commands: SlashCommandInfo[],
  readBody: ReadSkillBody
): Promise<string | undefined> {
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
}

export async function removeT3SkillSuffix(
  text: string,
  commands: SlashCommandInfo[],
  readFile: (path: string) => Promise<string>
): Promise<string> {
  if (!text.includes(blockStart)) return text;

  const bodies = new Map<string, Promise<string | undefined>>();

  const readBody: ReadSkillBody = (path) => {
    let body = bodies.get(path);

    if (body === undefined) {
      body = readFile(path)
        .then((content) => stripFrontmatter(content).trim())
        .catch(() => undefined);
      bodies.set(path, body);
    }

    return body;
  };

  for (let at = text.lastIndexOf(blockStart); at > 0; at = text.lastIndexOf(blockStart, at - 1)) {
    const prompt = text.slice(0, at);
    if ((await t3SkillSuffix(prompt, commands, readBody)) === text.slice(at)) return prompt;
  }

  return text;
}
