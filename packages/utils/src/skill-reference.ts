import { z } from "zod";

export const skillReferenceFormatSchema = z.string().max(512).includes("{path}");

export const defaultSkillReferenceFormat = "[{command}](<{path}>)";

type SkillCommandInfo = {
  readonly name: string;
  readonly source: string;
  readonly sourceInfo: { readonly path: string };
};

export type SkillReferenceCatalog = {
  readonly skills: ReadonlyMap<string, string>;
  readonly templates: ReadonlySet<string>;
};

export function skillReferenceCatalog(
  commands: readonly SkillCommandInfo[]
): SkillReferenceCatalog {
  return {
    skills: new Map(
      commands
        .filter((command) => command.source === "skill")
        .map((command) => [`/${command.name}`, command.sourceInfo.path])
    ),
    templates: new Set(
      commands.filter((command) => command.source === "prompt").map((command) => command.name)
    )
  };
}

function formatSkillReference(format: string, command: string, path: string): string {
  return format.replace(/\{(command|path)\}/gu, (_placeholder, key: string) =>
    key === "command" ? command : path
  );
}

export function expandSkillReferences(
  text: string,
  {
    catalog,
    format,
    resolve
  }: {
    catalog: SkillReferenceCatalog;
    format: string;
    resolve: (token: string) => string | undefined;
  }
): string {
  if (catalog.skills.size === 0) return text;

  const references = new Map<string, string[]>();

  for (const [command, path] of catalog.skills) {
    const reference = formatSkillReference(format, command, path).trimStart();
    const firstToken = reference.match(/^\S+/u)?.[0];
    if (firstToken === undefined) continue;
    const candidates = references.get(firstToken);
    if (candidates) candidates.push(reference);
    else references.set(firstToken, [reference]);
  }

  for (const candidates of references.values())
    candidates.sort((left, right) => right.length - left.length);

  const expansion = { existingReferenceEnd: 0, startsWithReference: false };

  const endsInPlaceholder = /\{(?:command|path)\}$/u.test(format);

  const complete = (reference: string, start: number) => {
    const next = text[start + reference.length];

    return (
      text.startsWith(reference, start) &&
      (next === undefined || /\s/u.test(next) || !endsInPlaceholder)
    );
  };

  const expanded = text.replace(/\S+/gu, (token, start: number) => {
    if (start < expansion.existingReferenceEnd) return token;

    const existing = references.get(token)?.find((reference) => complete(reference, start));

    if (existing !== undefined) {
      expansion.existingReferenceEnd = start + existing.length;
      if (start === 0) expansion.startsWithReference = true;

      return token;
    }

    const command = resolve(token);
    const path = command === undefined ? undefined : catalog.skills.get(command);
    if (command === undefined || path === undefined) return token;
    if (start === 0) expansion.startsWithReference = true;

    return formatSkillReference(format, command, path);
  });

  if (!expansion.startsWithReference) return expanded;

  const leadingCommand = expanded.match(/^\/skill:[^ ]+/u)?.[0];
  const leadingTemplate = expanded.match(/^\/(\S+)/u)?.[1];

  return (leadingCommand !== undefined && catalog.skills.has(leadingCommand)) ||
    (leadingTemplate !== undefined && catalog.templates.has(leadingTemplate))
    ? ` ${expanded}`
    : expanded;
}
