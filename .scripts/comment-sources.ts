import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { join, matchesGlob, resolve } from "node:path";

import { parseSync, type ParseResult } from "vite-plus";

import config from "../vite.config.ts";
import { commentBlocks, type CommentBlock } from "./comments.ts";

export const repositoryRoot = resolve(import.meta.dirname, "..");

function ruleOffPatterns(): string[] {
  return (config.lint?.overrides ?? [])
    .filter((override) => override.rules?.["workspace/no-comments"] === "off")
    .flatMap((override) => override.files);
}

function isSourceFile(file: string, excludedPatterns: readonly string[]): boolean {
  if (excludedPatterns.some((pattern) => matchesGlob(file, pattern))) return false;

  const path = join(repositoryRoot, file);

  return (
    lstatSync(path).isFile() && realpathSync(path) === join(realpathSync(repositoryRoot), file)
  );
}

function gitSourcePaths(): string[] {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.ts", "*.tsx"],
    { cwd: repositoryRoot, encoding: "utf8" }
  );

  return [...new Set(output.split("\0"))]
    .filter((file) => file !== "")
    .filter(
      (file) => lstatSync(join(repositoryRoot, file), { throwIfNoEntry: false }) !== undefined
    )
    .sort();
}

export function sourceFiles(): string[] {
  const excludedPatterns = [...(config.lint?.ignorePatterns ?? []), ...ruleOffPatterns()];

  return gitSourcePaths().filter((file) => isSourceFile(file, excludedPatterns));
}

export function parseSource(file: string, text: string): ParseResult {
  const parsed = parseSync(file, text, { preserveParens: false });
  const [error] = parsed.errors;

  if (error) throw new Error(`${file}: ${error.message}`);

  return parsed;
}

export function sourceCommentBlocks(file: string, text: string): CommentBlock[] {
  return commentBlocks(text, parseSource(file, text).comments);
}
