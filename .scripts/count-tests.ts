import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import { createVitest } from "vite-plus/test/node";
import { z } from "zod";

import { workspacePackages } from "./workspace-packages.ts";

const root = resolve(import.meta.dirname, "..");
const manifestSchema = z.object({ name: z.string() });

type Owner = { name: string; directory: string; tests: number };

function manifestOwner(directory: string): Owner {
  return {
    name: manifestSchema.parse(JSON.parse(readFileSync(join(directory, "package.json"), "utf8")))
      .name,
    directory: directory + sep,
    tests: 0
  };
}

const packages = workspacePackages()
  .map(({ directory }) => manifestOwner(directory))
  .sort((a, b) => a.name.localeCompare(b.name));
const workspace = manifestOwner(root);
const owners = [...packages, workspace];

process.env.TEST = "true";
process.env.VITEST = "true";
process.env.NODE_ENV ??= "test";

const vitest = await createVitest({ root, watch: false });

try {
  const { testModules, unhandledErrors } = await vitest.collect([], { staticParse: false });
  const suiteErrors = testModules
    .flatMap((module) => [module, ...module.children.allSuites()])
    .flatMap((suite) => suite.errors().map((error) => ({ error, project: suite.project })));

  if (unhandledErrors.length) vitest.logger.printUnhandledErrors(unhandledErrors);
  for (const { error, project } of suiteErrors) vitest.logger.printError(error, { project });

  if (unhandledErrors.length || suiteErrors.length) {
    process.exitCode = 1;
  } else {
    for (const module of testModules) {
      const path = resolve(module.moduleId);
      const owner = owners.find(({ directory }) => path.startsWith(directory)) ?? workspace;

      for (const test of module.children.allTests()) {
        if (test.result().state !== "skipped") owner.tests += 1;
      }
    }

    const rows = [
      ...owners.map((owner) => [owner.name, String(owner.tests)]),
      ["Total", String(owners.reduce((sum, owner) => sum + owner.tests, 0))]
    ];
    const width = Math.max(...rows.map(([name = ""]) => name.length));

    for (const [name = "", tests = ""] of rows) console.log(`${name.padEnd(width)}  ${tests}`);

    console.log("\nRuntime collection only; skipped/todo cases excluded. No tests ran.");
  }
} finally {
  await vitest.close();
}
