import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as pi from "@earendil-works/pi-coding-agent";
import { Editor, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";
import { parseSync, Visitor } from "vite-plus";
import { z } from "zod";

import {
  hostHashes,
  rendererHashes,
  inspectedPiVersion as widgetVersion
} from "../../../../packages/extensions/pi-editor-widgets/src/host.ts";
import { fingerprints as skillRecords } from "../../../../packages/extensions/pi-skills/src/editor.ts";
import {
  inspectedFingerprints as smartCompactRecords,
  inspectedPiVersion as smartCompactVersion
} from "../../../../packages/extensions/pi-smart-compact/src/compatibility.ts";
import { updateHashes } from "../../../../packages/extensions/pi-tool-display/src/host/assistant.ts";
import {
  inspectedPiVersion as displayVersion,
  hostHookHashes,
  modeHookHashes,
  rowContractHashes
} from "../../../../packages/extensions/pi-tool-display/src/host/compatibility.ts";
import { constructionHashes } from "../../../../packages/extensions/pi-tool-display/src/host/native-tools/compatibility.ts";
import { restoreFingerprints } from "../../../../packages/libs/src/tui/responsive-custom-ui/fullscreen-input.ts";

type Target = { name: string; method: unknown; hashes: ReadonlySet<string> };

type Records = readonly Readonly<Record<string, string>>[];

const fingerprintsSchema = z.object({
  version: z.string(),
  hashes: z.record(z.string(), z.record(z.string(), z.string()))
});

type Fingerprints = z.infer<typeof fingerprintsSchema>;

const session = (name: string): unknown => Reflect.get(pi.AgentSession.prototype, name);
const mode = (name: string): unknown => Reflect.get(pi.InteractiveMode.prototype, name);
const row = (name: string): unknown => Reflect.get(pi.ToolExecutionComponent.prototype, name);
const keyed = (
  table: Readonly<Record<string, ReadonlySet<string>>>,
  method: (name: string) => unknown
): Target[] => Object.entries(table).map(([name, hashes]) => ({ name, method: method(name), hashes }));

const recorded = (records: Records, method: (name: string) => unknown): Target[] =>
  Array.from(new Set(records.flatMap((record) => Object.keys(record))), (name) => ({
    name,
    method: method(name),
    hashes: new Set(records.flatMap((record) => record[name] ?? []))
  }));

const owners = {
  "packages/extensions/pi-tool-display/src/host/native-tools/compatibility.ts": () =>
    recorded(constructionHashes, session),
  "packages/extensions/pi-smart-compact/src/compatibility.ts": () => {
    const exceptions: Record<string, unknown> = { compact: pi.compact, manualCompact: session("compact") };

    return recorded(smartCompactRecords, (name) => (Object.hasOwn(exceptions, name) ? exceptions[name] : session(name)));
  },
  "packages/extensions/pi-editor-widgets/src/host.ts": () => [
    ...keyed(hostHashes, mode),
    { name: "mainScreenDoRender", method: Reflect.get(TuiMainScreen.prototype, "doRender"), hashes: rendererHashes },
    { name: "altScreenDoRender", method: Reflect.get(TuiAltScreen.prototype, "doRender"), hashes: rendererHashes }
  ],
  "packages/extensions/pi-tool-display/src/host/compatibility.ts": () => [
    ...keyed(hostHookHashes, mode),
    ...keyed(modeHookHashes, mode),
    ...keyed(rowContractHashes, row)
  ],
  "packages/extensions/pi-tool-display/src/host/assistant.ts": () => [
    {
      name: "updateContent",
      method: Reflect.get(pi.AssistantMessageComponent.prototype, "updateContent"),
      hashes: updateHashes
    }
  ],
  "packages/extensions/pi-skills/src/editor.ts": () =>
    recorded(skillRecords, (name) => Reflect.get(Editor.prototype, name)),
  "packages/libs/src/tui/responsive-custom-ui/fullscreen-input.ts": () => [
    {
      name: "getVisibleOverlayFocusRestore",
      method: Reflect.get(TuiAltScreen.prototype, "getVisibleOverlayFocusRestore"),
      hashes: restoreFingerprints
    }
  ]
} satisfies Record<string, () => Target[]>;

const inspectedVersions: Partial<Record<string, string>> = {
  "packages/extensions/pi-editor-widgets/src/host.ts": widgetVersion,
  "packages/extensions/pi-tool-display/src/host/compatibility.ts": displayVersion,
  "packages/extensions/pi-smart-compact/src/compatibility.ts": smartCompactVersion
} satisfies Partial<Record<keyof typeof owners, string>>;

const inspectedRecords: Partial<Record<string, Records>> = {
  "packages/extensions/pi-tool-display/src/host/native-tools/compatibility.ts": constructionHashes,
  "packages/extensions/pi-smart-compact/src/compatibility.ts": smartCompactRecords,
  "packages/extensions/pi-skills/src/editor.ts": skillRecords
} satisfies Partial<Record<keyof typeof owners, Records>>;

function matchesRecord(hashes: Record<string, string>, record: Readonly<Record<string, string>>): boolean {
  const names = Object.keys(hashes);

  return names.length === Object.keys(record).length && names.every((name) => record[name] === hashes[name]);
}

function listedHashes(): Map<string, Set<string>> {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "packages/*.ts"], {
    encoding: "utf8"
  })
    .split("\0")
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const listed = new Map<string, Set<string>>();

  for (const file of files) {
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    const { program, errors } = parseSync(file, readFileSync(file, "utf8"));

    if (errors.length > 0) {
      throw new Error(`Cannot parse ${file}:\n${errors.map((error) => error.codeframe ?? error.message).join("\n")}`);
    }

    const hashes = new Set<string>();

    new Visitor({
      Literal({ value }) {
        if (typeof value === "string" && /^[0-9a-f]{64}$/.test(value)) hashes.add(value);
      }
    }).visit(program);

    if (hashes.size > 0) listed.set(file, hashes);
  }

  return listed;
}

function fingerprints(): Fingerprints {
  const hashes: Fingerprints["hashes"] = {};

  for (const [owner, targets] of Object.entries(owners)) {
    hashes[owner] = Object.fromEntries(
      targets().map(({ name, method }) => [
        name,
        typeof method === "function"
          ? createHash("sha256").update(Function.prototype.toString.call(method)).digest("hex")
          : "missing"
      ])
    );
  }

  return { version: pi.VERSION, hashes };
}

export default function (): void {
  process.stderr.write(`FINGERPRINTS ${JSON.stringify(fingerprints())}\n`);
}

function parse(stderr: string): Fingerprints {
  const line = stderr.split("\n").find((entry) => entry.startsWith("FINGERPRINTS "));
  if (!line) throw new Error(`The bundled CLI printed no fingerprints:\n${stderr}`);

  return fingerprintsSchema.parse(JSON.parse(line.slice("FINGERPRINTS ".length)));
}

export function fingerprintProbe({
  cli,
  extension,
  home,
  parentEnv
}: {
  cli: string;
  extension: string;
  home: string;
  parentEnv: Readonly<NodeJS.ProcessEnv>;
}) {
  return {
    args: [cli, "--no-extensions", "-e", extension, "--help"],
    cwd: home,
    env: {
      PATH: parentEnv.PATH,
      SystemRoot: parentEnv.SystemRoot,
      HOME: home,
      USERPROFILE: home,
      PI_CODING_AGENT_DIR: join(home, "agent"),
      PI_OFFLINE: "1"
    }
  };
}

function cliFingerprints(): Fingerprints {
  const manifest = z.string().parse(findPackageJSON("@earendil-works/pi-coding-agent", import.meta.url));
  const cli = join(
    dirname(manifest),
    z.object({ bin: z.object({ pi: z.string() }) }).parse(JSON.parse(readFileSync(manifest, "utf8"))).bin.pi
  );
  const home = mkdtempSync(join(tmpdir(), "pi-fingerprints-"));

  try {
    const { args, ...options } = fingerprintProbe({
      cli,
      extension: fileURLToPath(import.meta.url),
      home,
      parentEnv: process.env
    });
    const probe = spawnSync(process.execPath, args, {
      ...options,
      encoding: "utf8",
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 60_000
    });

    if (probe.error) throw probe.error;
    if (probe.status !== 0) throw new Error(`The bundled CLI failed (${probe.status}):\n${probe.stderr}`);

    return parse(probe.stderr);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const builds = { api: fingerprints(), cli: cliFingerprints() };
  const listed = listedHashes();
  const targets = new Map(Object.entries(owners).map(([owner, ownerTargets]) => [owner, ownerTargets()]));
  let changed = 0;
  let unclaimed = 0;
  let versionMismatches = 0;
  let recordMismatches = 0;

  console.log(`Pi API ${builds.api.version}, bundled CLI ${builds.cli.version}`);

  for (const owner of new Set([...Object.keys(owners), ...listed.keys()])) {
    const inFile = listed.get(owner) ?? new Set<string>();
    const produced = new Set<string>();

    console.log(`\n${owner}${owner in owners ? "" : "  (not in owners)"}`);

    for (const [build, { version, hashes }] of Object.entries(builds)) {
      const pin = inspectedVersions[owner];

      if (pin !== undefined && pin !== version) {
        versionMismatches++;
        console.log(`  VERSION   ${build.padEnd(3)} inspected ${pin}, installed ${version}: review the version pin and fingerprints.`);
      }

      const records = inspectedRecords[owner];

      if (records !== undefined && !records.some((record) => matchesRecord(hashes[owner] ?? {}, record))) {
        recordMismatches++;
        console.log(`  RECORD    ${build.padEnd(3)} no listed record matches every method hash of this build: list the build's hashes together in one record.`);
      }

      for (const [name, hash] of Object.entries(hashes[owner] ?? {})) {
        const known = targets.get(owner)?.find((target) => target.name === name)?.hashes.has(hash) ?? false;

        produced.add(hash);

        if (!known) changed++;

        console.log(`  ${known ? "ok       " : "CHANGED  "} ${build.padEnd(3)} ${name} ${hash}`);
      }
    }

    for (const hash of inFile) {
      if (produced.has(hash)) continue;

      unclaimed++;
      console.log(`  UNCLAIMED         ${hash}`);
    }
  }

  console.log(
    `\n${changed} changed, ${unclaimed} unclaimed fingerprint(s), ${versionMismatches} version mismatch(es), ${recordMismatches} record mismatch(es).`
  );

  if (changed) {
    console.log(
      "Changed: the method is missing, or its hash is not listed under that method. Check that each hash sits under its own method, then diff the method source of the previous and installed releases before you replace the hash. See .agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints."
    );
  }

  if (unclaimed) {
    console.log("Unclaimed: add the hooked method's gate table to `owners`, or remove the stale hash.");
  }

  process.exitCode = changed || unclaimed || versionMismatches || recordMismatches ? 1 : 0;
}
