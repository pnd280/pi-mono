import { readFileSync } from "node:fs";

import { parseAllDocuments } from "yaml";
import { z } from "zod";

const hosts = ["pi-agent-core", "pi-ai", "pi-coding-agent", "pi-tui"].map((name) => `@earendil-works/${name}`);
const lockfile = "pnpm-lock.yaml";
const bootstrapSchema = z.object({
  importers: z.object({ ".": z.object({ packageManagerDependencies: z.record(z.string(), z.unknown()) }) }),
});
const workspaceSchema = z.object({ snapshots: z.record(z.string(), z.unknown()) });

function fail(message: string): never {
  console.log(`${lockfile}: ${message}`);
  process.exit(1);
}

const documents = parseAllDocuments(readFileSync(lockfile, "utf8"));

if (documents.some((document) => document.errors.length)) fail("cannot parse the YAML.");

const workspace = workspaceSchema.safeParse(
  documents.find((document) => !bootstrapSchema.safeParse(document.toJS()).success)?.toJS(),
);

if (!workspace.success) fail("the workspace document has no `snapshots:` map.");

const snapshots = new Map<string, string[]>(hosts.map((name) => [name, []]));
const keys = Object.keys(workspace.data.snapshots);

for (const key of keys) {
  const match = /^((?:@[^/@]+\/)?[^@]+)@(.+)$/.exec(key);

  snapshots.get(match?.[1] ?? "")?.push(match?.[2] ?? "");
}

let duplicated = 0;
let hostSnapshots = 0;

for (const [name, variants] of snapshots) {
  hostSnapshots += variants.length;
  if (variants.length <= 1) continue;

  duplicated++;
  console.log(`DUPLICATE ${name}: ${variants.length} snapshots`);
  for (const variant of variants) console.log(`  ${variant}`);
}

console.log(
  `${lockfile}: ${keys.length} workspace snapshot(s), ${hostSnapshots} Pi host package snapshot(s), ${duplicated} Pi host package(s) with more than one snapshot.`
);

if (duplicated) {
  console.log(
    [
      "Each snapshot installs its own copy, so workspace packages and Pi load two instances of the package.",
      "If the snapshots are different versions, align the declared versions and reinstall. If they differ only in a peer suffix, `vp dedupe`, `vp install --fix-lockfile`, and `vp update -r` do not remove the stale variant; remove it by hand:",
      "1. Find the stale peer with `vp why <peer>`.",
      "2. In pnpm-lock.yaml, delete the `snapshots:` entries whose key contains the stale peer version, replace each remaining `(<peer>@<stale version>)` reference with the current version, and delete the stale package entry when nothing references it.",
      "3. Run `vp install --frozen-lockfile` and this check again. Confirm that node_modules/.pnpm/ has one directory for the package.",
    ].join("\n")
  );
}

if (!hostSnapshots) console.log("No Pi host package snapshot found in the workspace `snapshots:` section.");

process.exitCode = duplicated || !hostSnapshots ? 1 : 0;
