// The workspace package directories, by area, for the root tools: count-tests.ts counts every area, build-release.ts releases shared packages and extensions, and check-docs.ts counts extensions.
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

// Each root that pnpm-workspace.yaml declares as `<root>/*`.
const areas = {
  apps: "app",
  packages: "shared",
  "packages/extensions": "extension"
} as const;

export type WorkspacePackage = {
  area: (typeof areas)[keyof typeof areas];
  /** The directory name, which the release tree keeps. */
  name: string;
  /** Absolute. */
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
