import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";

import { z } from "zod";

import { workspacePackages } from "./workspace-packages.ts";

const root = resolve(import.meta.dirname, "..");
const output = join(root, ".tmp/release");

rmSync(output, { recursive: true, force: true });

const sources = workspacePackages().flatMap(({ area, name, directory }) =>
  area === "app"
    ? []
    : [
        {
          directory,
          target: posix.join(area === "extension" ? "extensions" : "lib", name),
          extension: area === "extension"
        }
      ]
);

function readObject(path: string): object {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));

  if (typeof value !== "object" || value === null) throw new Error(`${path}: expected an object`);

  return value;
}

function writeJson(path: string, value: object): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

const developmentFile = /\.test\.ts$|^test-fixture\.ts$|^AGENTS\.md$|^tsconfig\.json$/;
const developmentDirectory = "validation";

function prune(directory: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      if (entry.name === developmentDirectory) rmSync(path, { recursive: true });
      else prune(path);
    } else if (developmentFile.test(entry.name)) {
      rmSync(path);
    }
  }
}

function pruned(target: string): boolean {
  const directories = posix.normalize(target).split("/");
  const file = directories.pop() ?? "";

  return directories.includes(developmentDirectory) || developmentFile.test(file);
}

const packResultSchema = z.object({ filename: z.string() });
const extensionManifestSchema = z.object({ pi: z.object({ extensions: z.array(z.string()) }) });
const exportsSchema = z.object({ exports: z.record(z.string(), z.string()) });
const extensionEntries: string[] = [];
const tarballs = mkdtempSync(join(tmpdir(), "pi-mono-release-"));

try {
  for (const { directory, target, extension } of sources) {
    const packed = execFileSync("pnpm", ["pack", "--json", "--pack-destination", tarballs], {
      cwd: directory,
      encoding: "utf8"
    });
    const { filename } = packResultSchema.parse(JSON.parse(packed));
    const destination = join(output, target);

    mkdirSync(destination, { recursive: true });
    execFileSync("tar", ["-xzf", filename, "-C", destination, "--strip-components=1"]);
    prune(destination);

    const manifest = readObject(join(destination, "package.json"));
    Reflect.deleteProperty(manifest, "scripts");
    Reflect.deleteProperty(manifest, "devDependencies");

    const { exports } = exportsSchema.parse(manifest);

    Reflect.set(
      manifest,
      "exports",
      Object.fromEntries(Object.entries(exports).filter(([, path]) => !pruned(path)))
    );

    writeJson(join(destination, "package.json"), manifest);

    if (extension) {
      for (const entry of extensionManifestSchema.parse(manifest).pi.extensions) {
        extensionEntries.push(`./${posix.join(target, entry)}`);
      }
    }
  }
} finally {
  rmSync(tarballs, { recursive: true, force: true });
}

const { version, engines } = z
  .object({
    version: z.string(),
    engines: z.object({ node: z.string().regex(/^>=\d+(\.\d+){0,2}$/) })
  })
  .parse(readObject(join(root, "package.json")));
const nodeEngineNotice = "node-engine-notice.ts";

cpSync(join(import.meta.dirname, nodeEngineNotice), join(output, nodeEngineNotice));

writeJson(join(output, "package.json"), {
  name: "pi-mono",
  version,
  private: true,
  engines,
  workspaces: ["extensions/*", "lib/*"],
  pi: { extensions: [`./${nodeEngineNotice}`, ...extensionEntries] }
});
writeFileSync(
  join(output, "pnpm-workspace.yaml"),
  "packages:\n  - extensions/*\n  - lib/*\nlinkWorkspacePackages: true\nautoInstallPeers: false\n"
);
writeFileSync(
  join(output, ".gitignore"),
  "node_modules/\npackage-lock.json\npnpm-lock.yaml\nbun.lock\nbun.lockb\n"
);
writeFileSync(
  join(output, "README.md"),
  [
    "# pi-mono release",
    "",
    "CI generates this branch from the default branch. Do not edit it.",
    "",
    "Read the README on the default branch for the extension list and install commands.",
    ""
  ].join("\n")
);

const check = mkdtempSync(join(tmpdir(), "pi-mono-release-check-"));

try {
  const release = join(check, "release");
  const agentDir = join(check, "agent");
  cpSync(output, release, { recursive: true });

  execFileSync("npm", ["install", "--omit=dev", "--legacy-peer-deps"], {
    cwd: release,
    stdio: "inherit"
  });

  const pi = join(root, "node_modules/.bin/pi");
  const provider = join(import.meta.dirname, "release-check-provider.ts");
  const reply = execFileSync(
    pi,
    ["-e", release, "-e", provider, "--no-session", "--model", "release-check/model", "-p", "ok"],
    {
      cwd: release,
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"]
    }
  ).trim();

  if (reply !== "ok") throw new Error(`Release check failed:\n${reply}`);
} finally {
  rmSync(check, { recursive: true, force: true });
}

console.log(`Built ${output} with ${extensionEntries.length} extensions`);
