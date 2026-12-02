import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

const areas = {
  apps: "app",
  packages: "shared",
  "packages/extensions": "extension"
} as const;

export type WorkspacePackage = {
  area: (typeof areas)[keyof typeof areas];
  name: string;
  directory: string;
};

export function workspacePackages(): WorkspacePackage[] {
  return Object.entries(areas).flatMap(([parent, area]) =>
    readdirSync(join(root, parent), { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && existsSync(join(root, parent, entry.name, "package.json"))
      )
      .map((entry) => entry.name)
      .sort()
      .map((name) => ({ area, name, directory: join(root, parent, name) }))
  );
}
