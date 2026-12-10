import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { containsPath } from "@pi-mono/utils/paths";
import ignore, { type Ignore } from "ignore";

import { sortDirectories } from "./scopes.ts";

export type SkillFolders = ReadonlyMap<string, readonly string[]>;

const folderNames = [path.join(".pi", "skills"), path.join(".agents", "skills")];
const ignoreFiles = [".gitignore", ".ignore", ".fdignore"];

function posixRelative(base: string, target: string): string {
  return path.relative(base, target).split(path.sep).join("/");
}

async function ancestors(root: string): Promise<string[]> {
  const above: string[] = [];

  for (let directory = root; ;) {
    try {
      await lstat(path.join(directory, ".git"));

      return above;
    } catch {
      const parent = path.dirname(directory);
      if (parent === directory) return [];
      above.unshift(parent);
      directory = parent;
    }
  }
}

function baseRule(line: string, prefix: string): string[] {
  if (line.startsWith("#")) return [];
  const negated = line.startsWith("!");
  const pattern = negated ? line.slice(1) : line;
  if (!pattern.trim()) return [];
  const anchored = pattern.trimEnd().replace(/\/$/, "").includes("/");
  const rooted = prefix + (anchored ? pattern.replace(/^\//, "") : `**/${pattern}`);

  return [negated ? `!${rooted}` : rooted];
}

async function withRules(parent: Ignore, directory: string, base: string): Promise<Ignore> {
  const relative = posixRelative(base, directory);
  const prefix = relative ? `${relative.replace(/[\\*?[!#]/g, "\\$&")}/` : "";
  let matcher = parent;

  for (const name of ignoreFiles) {
    try {
      const content = await readFile(path.join(directory, name), "utf8");
      if (matcher === parent) matcher = ignore().add(parent);
      matcher.add(
        prefix ? content.split(/\r?\n/).flatMap((line) => baseRule(line, prefix)) : content
      );
    } catch {}
  }

  return matcher;
}

async function skillFolder(folder: string, root: string): Promise<boolean> {
  try {
    const target = await realpath(folder);

    return containsPath(root, target) && (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

export async function findSkillFolders(cwd: string): Promise<SkillFolders> {
  const found = new Map<string, string[]>();
  let root: string;

  try {
    root = await realpath(cwd);
  } catch {
    return found;
  }

  const home = await realpath(homedir()).catch(() => homedir());
  if (containsPath(root, home)) return found;

  const above = await ancestors(root);
  const base = above[0] ?? root;
  let rules = ignore();
  for (const directory of above) rules = await withRules(rules, directory, base);

  const probe = async (
    directory: string,
    lexical: string,
    lowerCaseNames?: ReadonlySet<string>
  ): Promise<void> => {
    const folders: string[] = [];

    for (const name of folderNames)
      if (
        (!lowerCaseNames || lowerCaseNames.has(name.split(path.sep)[0] ?? name)) &&
        (await skillFolder(path.join(directory, name), root))
      )
        folders.push(path.join(lexical, name));

    if (folders.length) found.set(lexical, folders);
  };

  const search = async (directory: string, inherited: Ignore, lexical?: string): Promise<void> => {
    let entries;

    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      if (lexical !== undefined) await probe(directory, lexical);

      return;
    }

    const lowerCaseNames = entries.every((entry) => /^\p{ASCII}*$/u.test(entry.name))
      ? new Set(entries.map((entry) => entry.name.toLowerCase()))
      : undefined;
    const rules = await withRules(inherited, directory, base);
    if (lexical !== undefined) await probe(directory, lexical, lowerCaseNames);

    await Promise.all(
      entries.map(async (entry) => {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules")
          return;
        const child = path.join(directory, entry.name);
        if (rules.ignores(`${posixRelative(base, child)}/`)) return;
        await search(child, rules, path.join(cwd, path.relative(root, child)));
      })
    );
  };

  await search(root, rules);

  return new Map(
    sortDirectories(found.keys()).map((directory) => [directory, found.get(directory) ?? []])
  );
}
