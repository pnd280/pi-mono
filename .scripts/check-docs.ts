import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { workspacePackages } from "./workspace-packages.ts";

const root = resolve(import.meta.dirname, "..");

function markdownFiles(): string[] {
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "*.md"],
    { cwd: root, encoding: "utf8" }
  );

  return listed
    .split("\0")
    .filter((file) => file !== "" && !file.startsWith("changelog/") && existsSync(join(root, file)))
    .map((file) => join(root, file));
}

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

function exists(path: string): boolean {
  if (!existsSync(path)) return false;
  let directory = root;

  for (const segment of relative(root, path).split(sep)) {
    if (!readdirSync(directory).includes(segment)) return false;
    directory = join(directory, segment);
  }

  return true;
}

function withoutFences(text: string): string {
  return text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[`~]*[ \t]*$/gm, (block) =>
    block.replace(/[^\n]/g, "")
  );
}

const anchorCache = new Map<string, Set<string>>();

function anchors(file: string): Set<string> {
  const cached = anchorCache.get(file);

  if (cached) return cached;

  const found = new Set<string>();
  const seen = new Map<string, number>();

  for (const [, heading = ""] of withoutFences(readFileSync(file, "utf8")).matchAll(
    /^#{1,6}\s+(.+?)\s*#*$/gm
  )) {
    const slug = heading
      .toLowerCase()
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    let count = seen.get(slug) ?? 0;
    let anchor = count ? `${slug}-${count}` : slug;

    while (found.has(anchor)) anchor = `${slug}-${++count}`;
    found.add(anchor);
    seen.set(slug, count);
  }

  anchorCache.set(file, found);

  return found;
}

function checkJsonc(text: string, name: string): string[] {
  return Array.from(text.matchAll(/^```jsonc\n([\s\S]*?)^```$/gm), ({ 1: body = "", index }) => {
    try {
      JSON.parse(body.replace(/^[ \t]*\/\/.*$/gm, ""));

      return "";
    } catch (error) {
      return `${name}:${lineAt(text, index)}: jsonc block is not valid JSON after removing whole-line // comments; put each comment on a line of its own: ${error instanceof Error ? error.message : String(error)}`;
    }
  }).filter(Boolean);
}

function checkFile(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const name = relative(root, file);
  const scanned = withoutFences(text);
  const problems = /^packages\/extensions\/[^/]+\/README\.md$/.test(name.split(sep).join("/"))
    ? checkJsonc(text, name)
    : [];
  const linkText = scanned.replace(/`[^`\n]*`/g, "");

  for (const { 1: target = "", index } of linkText.matchAll(
    /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
  )) {
    const at = `${name}:${lineAt(linkText, index)}`;

    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;

    const [path = "", anchor] = target.split("#", 2);
    const destination = path ? resolve(dirname(file), decodeURIComponent(path)) : file;

    if (!exists(destination)) {
      problems.push(`${at}: missing link target ${target}`);
      continue;
    }

    if (
      anchor &&
      destination.endsWith(".md") &&
      !anchors(destination).has(decodeURIComponent(anchor).toLowerCase())
    ) {
      problems.push(`${at}: missing anchor ${target}`);
    }
  }

  return problems;
}

function checkExtensionCount(): string[] {
  const count = workspacePackages().filter(({ area }) => area === "extension").length;

  return ["README.md", "docs/assets/hero.html"].flatMap((file) => {
    const text = readFileSync(join(root, file), "utf8");

    return Array.from(text.matchAll(/\b(\d+) extensions\b/g), ({ 1: found, index }) =>
      Number(found) === count
        ? ""
        : `${file}:${lineAt(text, index)}: "${found} extensions"; packages/extensions/ has ${count}. After you fix hero.html, re-render the PNGs with docs/assets/README.md#re-render-the-screenshots.`
    ).filter(Boolean);
  });
}

const files =
  process.argv.length > 2 ? process.argv.slice(2).map((file) => resolve(file)) : markdownFiles();
const problems = [...files.flatMap(checkFile), ...checkExtensionCount()];

for (const problem of problems) console.error(problem);

console.log(`Checked ${files.length} Markdown files: ${problems.length} problem(s).`);
process.exitCode = problems.length ? 1 : 0;
