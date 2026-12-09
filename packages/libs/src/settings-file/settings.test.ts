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
import { dirname, join } from "node:path";

import { lockSync } from "proper-lockfile";
import { expect, it, onTestFinished } from "vite-plus/test";
import { z } from "zod";

import { loadSkillReferenceFormat } from "../skill-reference-settings/index.ts";
import { STEP_TIMEOUT_MS } from "../validation/pi-process/index.ts";
import type { SettingsScope } from "./scopes.ts";
import { settingsSection } from "./section.ts";
import { readSettingsRecord, replaceSettingsField } from "./transaction.ts";

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "pi-settings-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

  return directory;
}

function fixture(agentName = "agent") {
  const root = temporaryDirectory();
  const agentDir = join(root, agentName);
  const cwd = join(root, "project");
  const open = (projectTrusted: boolean, directory = cwd) =>
    settingsSection({
      cwd: directory,
      agentDir,
      projectTrusted,
      key: "ext.test",
      field: "order",
      schema: z.array(z.string()).max(2),
      invalidValue: "Invalid order.",
      loadWarning: (path) => `Cannot load ${path}.`
    });
  const section = open(true);

  const write = (scope: SettingsScope, value: unknown) => {
    mkdirSync(dirname(section.paths[scope]), { recursive: true });
    writeFileSync(section.paths[scope], JSON.stringify(value));
  };

  return { agentDir, cwd, open, section, write };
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

it("reads only trusted current-directory project settings and refuses untrusted project writes", () => {
  const { agentDir, cwd, open, write } = fixture();
  const skillKey = "ext.skill-fixture";
  write("global", {
    "ext.test": { order: ["g"] },
    [skillKey]: { expansionFormat: "{command} ({path})" }
  });
  write("project", {
    "ext.test": { order: ["p"] },
    [skillKey]: { expansionFormat: "Read {path} for {command}" }
  });
  const child = join(cwd, "child");
  mkdirSync(child);

  const untrusted = open(false);
  const before = readFileSync(untrusted.paths.project, "utf8");
  expect(untrusted.load()).toEqual({ global: ["g"], project: undefined, warnings: [] });
  expect(() => untrusted.save("project", ["a"])).toThrow("Trust this project");
  expect(readFileSync(untrusted.paths.project, "utf8")).toBe(before);
  expect(open(true, child).load()).toEqual({ global: ["g"], project: undefined, warnings: [] });

  expect(loadSkillReferenceFormat(skillKey, { cwd, agentDir, projectTrusted: false })).toBe(
    "{command} ({path})"
  );
  expect(loadSkillReferenceFormat(skillKey, { cwd, agentDir, projectTrusted: true })).toBe(
    "Read {path} for {command}"
  );
  expect(loadSkillReferenceFormat(skillKey, { cwd: child, agentDir, projectTrusted: true })).toBe(
    "{command} ({path})"
  );
});

it("replaces only the owned field in fresh settings, leaving unrelated fields and the other scope untouched", () => {
  const { section, write } = fixture();
  write("global", { theme: "dark", "ext.test": { order: ["a"] } });
  section.load();
  write("global", {
    theme: "light",
    "ext.test": { ["__proto__"]: "kept", order: 123, future: true },
    nested: { preserved: 2 }
  });
  section.save("global", ["b"]);
  expect(JSON.parse(readFileSync(section.paths.global, "utf8"))).toEqual({
    theme: "light",
    "ext.test": { ["__proto__"]: "kept", order: ["b"], future: true },
    nested: { preserved: 2 }
  });
  const before = readFileSync(section.paths.global, "utf8");
  section.save("project", ["c"]);
  expect(readFileSync(section.paths.global, "utf8")).toBe(before);
  expect(section.load()).toEqual({ global: ["b"], project: ["c"], warnings: [] });
});

it("writes nothing on load or invalid saves, and refuses held locks without overwriting", () => {
  const { section, write } = fixture();
  expect(section.load()).toEqual({ global: undefined, project: undefined, warnings: [] });
  expect(existsSync(section.paths.global)).toBe(false);
  expect(() => section.save("global", ["a", "b", "c"])).toThrow("Invalid order.");
  expect(existsSync(section.paths.global)).toBe(false);

  write("global", { "ext.test": { order: ["a"] } });
  const unlock = lockSync(section.paths.global, { realpath: false });

  try {
    expect(() => section.save("global", ["b"])).toThrow("locks");
    expect(section.load().global).toEqual(["a"]);
  } finally {
    unlock();
  }
});

it.runIf(process.platform !== "win32")(
  "sanitises diagnostic paths without changing settings destinations",
  () => {
    const { section, write } = fixture("agent\x1b[2J\x07");
    const path = section.paths.global;
    write("global", { "ext.test": { order: 123 } });
    const before = readFileSync(path, "utf8");
    expect(section.load().warnings).toEqual([expect.stringContaining("agent/settings.json.")]);
    expect(readFileSync(path, "utf8")).toBe(before);
    write("global", { "ext.test": null });
    expect(() => section.save("global", ["a"])).toThrow("File: " + path.replace("\x1b[2J\x07", ""));
    write("global", {});
    section.save("global", ["a"]);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ "ext.test": { order: ["a"] } });
  }
);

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
