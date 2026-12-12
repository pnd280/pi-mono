import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished } from "vite-plus/test";

import { defaultLayout } from "./layout.ts";
import { widgetSettings } from "./settings.ts";

it("refuses a project save in an untrusted project and writes a save only to its own scope's file", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-editor-widgets-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  const projectSource = '{"marker":"project"}';
  writeFileSync(join(cwd, ".pi", "settings.json"), projectSource);

  const untrusted = widgetSettings({ cwd, projectTrusted: false, agentDir });
  expect(() => untrusted.save("project", defaultLayout())).toThrow("Trust this project");
  expect(readFileSync(untrusted.paths.project, "utf8")).toBe(projectSource);
  expect(existsSync(untrusted.paths.global)).toBe(false);

  const trusted = widgetSettings({ cwd, projectTrusted: true, agentDir });
  trusted.save("global", defaultLayout());
  expect(readFileSync(trusted.paths.project, "utf8")).toBe(projectSource);
  expect(trusted.load()).toEqual({ global: defaultLayout(), project: undefined, warnings: [] });
});
