import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";

import { lockSync } from "proper-lockfile";
import { expect, it, onTestFinished } from "vite-plus/test";
import { z } from "zod";

import { STEP_TIMEOUT_MS } from "../validation/pi-process/index.ts";
import { loadScopedSettings, resolveSettingsPath, settingsPaths } from "./scopes.ts";
import { readSettingsRecord, replaceSettingsField } from "./transaction.ts";

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "pi-settings-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

  return directory;
}

it.skipIf(process.platform === "win32")(
  "rejects a configured FIFO without blocking the startup reader",
  () => {
    const fifo = join(temporaryDirectory(), "settings.json");
    execFileSync("mkfifo", [fifo], { timeout: STEP_TIMEOUT_MS });

    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
        import { readSettingsFile } from ${JSON.stringify(new URL("./read.ts", import.meta.url).href)};
        if (readSettingsFile(${JSON.stringify(fifo)}) === undefined) process.stdout.write("rejected");
      `
      ],
      { encoding: "utf8", timeout: STEP_TIMEOUT_MS }
    );
    expect(output).toBe("rejected");
  }
);

it("loads only global and trusted current-directory project sections, leaving out invalid or unreadable ones with a warning and writing nothing", () => {
  const root = temporaryDirectory();
  const agentName = process.platform === "win32" ? "agent" : "agent\x1b[2J\x07";
  const agentDir = join(root, agentName);
  const cwd = join(root, "project");
  const paths = settingsPaths(cwd, agentDir);

  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  };

  const schema = z.strictObject({ order: z.array(z.string()).max(2) });
  const load = (projectTrusted: boolean, directory = cwd) =>
    loadScopedSettings("ext.test", schema, { cwd: directory, projectTrusted, agentDir });
  const shownGlobal = join(root, "agent", "settings.json");
  write(paths.global, { "ext.test": { order: ["g"] } });
  write(paths.project, { "ext.test": { order: ["p"] } });
  mkdirSync(join(cwd, "child"));

  expect(load(true)).toEqual({
    global: { path: paths.global, value: { order: ["g"] } },
    project: { path: paths.project, value: { order: ["p"] } },
    warnings: []
  });
  expect(load(false)).toEqual({
    global: { path: paths.global, value: { order: ["g"] } },
    warnings: []
  });
  expect(load(true, join(cwd, "child")).project).toBeUndefined();

  write(paths.global, { "ext.test": { order: ["a", "b", "SECRET"], SECRET_KEY: 1 } });
  expect(load(true)).toEqual({
    project: { path: paths.project, value: { order: ["p"] } },
    warnings: [
      `ext.test in ${shownGlobal} is ignored: invalid order, unknown fields. Fix it, then run /reload.`
    ]
  });
  write(paths.global, "{broken");
  expect(load(true).warnings).toEqual([
    `${shownGlobal} could not be read, so its ext.test section is ignored. Check access, JSON syntax, and the 1 MiB limit, then run /reload.`
  ]);
  expect(readFileSync(paths.global, "utf8")).toBe("{broken");
  rmSync(paths.global);
  expect(load(true).global).toBeUndefined();
  expect(existsSync(paths.global)).toBe(false);
});

it.each([
  ["/c/tools/a.ts", win32, "C:\\tools\\a.ts"],
  ["/mnt/c/tools/a.ts", win32, "C:\\tools\\a.ts"],
  ["/c/tools/a.ts", posix, "/c/tools/a.ts"]
])("resolves the settings entry %s to the file that Pi reads", (entry, paths, expected) => {
  const settings = paths === win32 ? "D:\\proj\\.pi\\settings.json" : "/proj/.pi/settings.json";

  expect(resolveSettingsPath(entry, settings, paths)).toBe(expected);
});

it("refuses a held lock without overwriting the file", () => {
  const path = join(temporaryDirectory(), "settings.json");
  writeFileSync(path, '{"ext.test":{"order":["a"]}}');
  const unlock = lockSync(path, { realpath: false });

  try {
    expect(() =>
      replaceSettingsField(path, { key: "ext.test", field: "order", value: ["b"] })
    ).toThrow();
    expect(readFileSync(path, "utf8")).toBe('{"ext.test":{"order":["a"]}}');
  } finally {
    unlock();
  }
});

it("leaves the file untouched when the section is not an object and releases the lock for a later update", () => {
  const directory = temporaryDirectory();
  const path = join(directory, "settings.json");
  const original = '{"theme":"dark","ext.test":["kept"]}\n';
  writeFileSync(path, original);
  expect(() =>
    replaceSettingsField(path, { key: "ext.test", field: "order", value: ["a"] })
  ).toThrow("object");
  expect(readFileSync(path, "utf8")).toBe(original);
  expect(readdirSync(directory)).toEqual(["settings.json"]);
  replaceSettingsField(path, { key: "ext.other", field: "order", value: ["a"] });
  expect(readSettingsRecord(path)).toEqual({
    theme: "dark",
    "ext.test": ["kept"],
    "ext.other": { order: ["a"] }
  });
  expect(readdirSync(directory)).toEqual(["settings.json"]);
});

it("preserves unrelated JSON keys, including names inherited by ordinary objects", () => {
  const path = join(temporaryDirectory(), "settings.json");
  const original =
    '{"__proto__":{"kept":true},"constructor":"kept","ext.test":{"constructor":"kept","order":1}}';
  writeFileSync(path, original);
  replaceSettingsField(path, { key: "ext.test", field: "order", value: ["b"] });
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(
    JSON.parse(original.replace('"order":1', '"order":["b"]'))
  );
});

it.each([
  ["malformed input", "{broken"],
  ["invalid UTF-8 input", Buffer.from('{"unused":"\xff"}', "latin1")],
  ["a non-object JSON root", "[]"],
  ["output above 1 MiB after formatting", JSON.stringify({ unused: "x".repeat(1024 * 1024 - 64) })]
])("refuses %s without replacing the file", (_case, content) => {
  const directory = temporaryDirectory();
  const path = join(directory, "settings.json");
  writeFileSync(path, content);
  const before = readFileSync(path);
  expect(() =>
    replaceSettingsField(path, { key: "added", field: "order", value: ["a"] })
  ).toThrow();
  expect(readFileSync(path).equals(before)).toBe(true);
  expect(readdirSync(directory)).toEqual(["settings.json"]);
});

it("follows an existing settings symlink, excludes writers through other aliases, and refuses to replace a dangling link", () => {
  const directory = temporaryDirectory();
  const path = join(directory, "settings.json");
  const target = join(directory, "target.json");
  writeFileSync(target, '{"theme":"dark"}');
  symlinkSync(target, path);
  replaceSettingsField(path, { key: "ext.test", field: "order", value: ["a"] });
  expect(lstatSync(path).isSymbolicLink()).toBe(true);
  expect(readSettingsRecord(target)).toEqual({ theme: "dark", "ext.test": { order: ["a"] } });
  const value = {
    toJSON: () => {
      expect(() =>
        replaceSettingsField(target, { key: "ext.other", field: "order", value: ["x"] })
      ).toThrow();

      return ["b"];
    }
  };
  replaceSettingsField(path, { key: "ext.test", field: "order", value });
  expect(readSettingsRecord(target)).toEqual({ theme: "dark", "ext.test": { order: ["b"] } });
  rmSync(target);
  expect(() =>
    replaceSettingsField(path, { key: "ext.test", field: "order", value: ["c"] })
  ).toThrow();
  expect(lstatSync(path).isSymbolicLink()).toBe(true);
  expect(existsSync(target)).toBe(false);
});

it.runIf(process.platform !== "win32")(
  "keeps existing mode bits across atomic replacement and creates new records privately",
  () => {
    const path = join(temporaryDirectory(), "settings.json");
    expect(readSettingsRecord(path)).toEqual({});
    replaceSettingsField(path, { key: "ext.test", field: "first", value: true });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    rmSync(path);
    writeFileSync(path, "{}");
    chmodSync(path, 0o666);
    const mode = statSync(path).mode & 0o777;
    replaceSettingsField(path, { key: "ext.test", field: "second", value: true });
    expect(statSync(path).mode & 0o777).toBe(mode);
  }
);
