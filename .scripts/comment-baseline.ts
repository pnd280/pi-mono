import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parseSource, repositoryRoot, sourceFiles } from "./comment-sources.ts";
import { deletableComments } from "./comments.ts";
import { baselineFile, baselineSchema, baselineUpdateCommand } from "./no-comments-rule.ts";

export type BaselineUpdate = { baseline: Record<string, number>; problems: string[] };

export function updatedBaseline(
  current: Readonly<Record<string, number>>,
  counts: ReadonlyMap<string, number>
): BaselineUpdate {
  const baseline: Record<string, number> = {};
  const problems: string[] = [];

  for (const [file, count] of [...counts].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const allowance = current[file] ?? 0;
    if (count > allowance)
      problems.push(
        `${file} has ${count} non-directive comments but ${baselineFile} allows ${allowance}. Delete the new comments; the baseline only shrinks.`
      );
    else if (count > 0) baseline[file] = count;
  }

  return { baseline, problems };
}

function treeCounts(): Map<string, number> {
  const counts = new Map<string, number>();

  for (const file of sourceFiles()) {
    const text = readFileSync(join(repositoryRoot, file), "utf8");
    counts.set(file, deletableComments(parseSource(file, text).comments).length);
  }

  return counts;
}

function main(args: readonly string[]): number {
  const path = join(repositoryRoot, baselineFile);

  if (!existsSync(path)) {
    console.error(`${baselineFile} is missing. Restore it; an empty baseline is \`{}\`.`);

    return 1;
  }

  const currentText = readFileSync(path, "utf8");
  const { baseline, problems } = updatedBaseline(
    baselineSchema.parse(JSON.parse(currentText)),
    treeCounts()
  );
  const updatedText = `${JSON.stringify(baseline, undefined, 2)}\n`;

  if (problems.length > 0) {
    console.error(problems.join("\n"));

    return 1;
  }

  if (args.includes("--check")) {
    if (updatedText === currentText) return 0;
    console.error(
      `${baselineFile} is out of date: it allows comments that no longer exist or lists files that are gone. Run \`${baselineUpdateCommand}\`.`
    );

    return 1;
  }

  writeFileSync(path, updatedText);
  console.log(
    `${baselineFile}: ${Object.keys(baseline).length} files, ${Object.values(baseline).reduce((sum, count) => sum + count, 0)} comments allowed`
  );

  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
