# Workspace development

[Workspace overview](../README.md)

## Setup

Complete [workspace setup](../README.md#setup).

## Code and tooling

Vite+ runs formatting, lint, types, and tests through root [vite.config.ts](../vite.config.ts). Lint warnings fail checks. Tests follow the [runner convention](agents/testing.md#runner).

Packages extend the compiler options in [tsconfig.base.json](../tsconfig.base.json), and workspace lint rules live in the [lint plugin](../.scripts/lint-plugin.ts).

## Focused validation

Run checks from the repository root.

The [verification workflow](agents/verification.md) gives the `vp check` and `vp test run` commands to run for each changed package.

To run one-off TypeScript against workspace source, put a `*.test.ts` file in a `.tmp/<probe>/` directory and run `vp test run --root .tmp/<probe> --silent=false`. Plain `node` strips types only, so it rejects workspace code that uses TypeScript-only syntax, such as parameter properties.

The `vpr` commands below run tasks defined in the root [vite.config.ts](../vite.config.ts).

Workspace commands:

| Command                  | Scope                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vpr check`              | `vp check .` (formatting, linting, and type checking), then `docs:check`, `fingerprints:check`, and `lockfile:check`                                                                                                                                                                                          |
| `vpr docs:check`         | Markdown links and anchors, extension README `jsonc` blocks, and the extension count in the README and hero image, checked by [check-docs.ts](../.scripts/check-docs.ts). Without file arguments, it skips `changelog/`, because past changelogs are not edited and can link to docs that were removed later. |
| `vpr fingerprints:check` | [Host fingerprints](../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints) of private Pi methods                                                                                                                                                                                   |
| `vpr lockfile:check`     | Fails if a Pi host package has multiple lockfile snapshots, or if the workspace lockfile has no Pi host package snapshot                                                                                                                                                                                      |
| `vpr test`               | All tests in one Vitest invocation                                                                                                                                                                                                                                                                            |
| `vp check`               | Formatting, linting, and type checking without changing source files                                                                                                                                                                                                                                          |
| `vp fmt --check`         | Formatting without writes                                                                                                                                                                                                                                                                                     |
| `vp fmt`                 | Apply formatting                                                                                                                                                                                                                                                                                              |

`fingerprints:check` hashes each private method in both the workspace API build and the bundled CLI. For the CLI, [fingerprints.ts](../.agents/skills/pi-update/scripts/fingerprints.ts) loads itself into Pi as an extension, so it must stay a `.ts` file: the bundled CLI maps `@earendil-works/*` imports to its own classes only for TypeScript extensions, and Node would load a `.mjs` file against the API build. The probe runs Pi with a temporary home directory, setting `HOME` and `USERPROFILE` and keeping `SystemRoot` for Windows, so that it reads none of the user's credentials, extensions, or project resources.

`lockfile:check` exists because a second snapshot of a Pi host package, such as a stale peer variant that `vp update` leaves behind, installs a second copy of that package and breaks `instanceof` checks and shared module state between workspace packages and Pi.

## Packages and dependencies

Each package declares its supported imports and dependencies; shared versions come from the workspace catalog.

### Dependencies

Keep shared development tooling and Pi host packages in root `devDependencies`; declare package-specific dependencies locally. Use `workspace:*` for local packages and `catalog:` for external versions in [pnpm-workspace.yaml](../pnpm-workspace.yaml). Pi `peerDependencies` use `catalog:pi-host` to retain host-supplied versions independently of development versions.

Runtime code can import only the host entry points that Pi supplies to installed extensions:

- the `@earendil-works/pi-ai` root, `/compat`, `/models`, `/oauth`, and `/providers/all`
- the roots of `@earendil-works/pi-agent-core`, `@earendil-works/pi-tui`, and `@earendil-works/pi-coding-agent`
- `typebox` with `/compile` and `/value`

Inside the workspace, other subpaths resolve to the development copy in `node_modules`, so lint rejects value imports of them in runtime code. Type imports are allowed, because TypeScript removes them before Pi runs the code. Worker entries get none of these entry points. Lint checks only the entry files, not the modules that they import, and no automated check covers those modules.

Use `vp add --save-catalog`, `vp remove`, or `vp update`; include pnpm lockfile changes.

When updating Vite+, keep the direct `vite` alias and override aligned with `vp toolchain` for Vitest's pnpm peer dependency; let Vite+ select its transitive Vitest version.

### Pi extension entry points

Before editing extension manifests or Pi host or runtime dependencies, read the package documentation for the workspace's installed version through [Pi API references](agents/pi-docs.md).

Keep the default Pi factory in `src/index.ts` and only this export in package-root `index.ts`:

```ts
export { default } from "./src/index.ts";
```

Set `pi.extensions` to `["./index.ts"]`; include the wrapper in `tsconfig.json` and checks. It gives local extensions their package directory name in Pi's compact startup list.

### Release branch

Users [install](../README.md#install) the generated `release` branch.

Pull requests run [check.yml](../.github/workflows/check.yml). On each push to `master`, [release.yml](../.github/workflows/release.yml) runs the same checks first.

When they pass, its `release` job builds the tree with [build-release.ts](../.scripts/build-release.ts) and commits it to `release` when the tree changed. The first publication creates the branch.

- Workflow runs can reach the `release` job out of order, so the job publishes only when its commit is still the head of `master`.
- The job's concurrency group keeps all pending jobs (`queue: max`), so a late older run cannot cancel the pending job for the current commit.
- The job never force-pushes, so commits that users installed stay available.
- Both workflows pin their actions to commit SHAs, so a moved action tag cannot change the code that CI runs.

To release a version, follow the [release procedure](release.md). The job tags the first `release` commit that has a version `v<version>`, if that tag does not exist yet, and pushes the branch and the tag in one atomic push, so a failed push publishes neither. Tags never move, so a tag always names the same build. A push without a version change moves only the branch. When the build matches the `release` branch, the job still pushes a missing version tag, so a rerun recovers a tag that an earlier run failed to push.

The build includes every package under `packages/` and `packages/extensions/`, so a new extension needs no release change. It runs these steps:

1. Pack each package with `pnpm pack`, which replaces the `workspace:` and `catalog:` specifiers that npm rejects.
2. Remove tests, `test-fixture.ts`, `validation/` fixtures, `AGENTS.md`, `tsconfig.json`, scripts, development dependencies, and the `exports` entries that point at removed files. This is safe only while the `boundaries/dependencies` lint rule in [vite.config.ts](../vite.config.ts) keeps runtime modules from importing tests and fixtures.
3. Copy [node-engine-notice.ts](../.scripts/node-engine-notice.ts) to the release root and list it first among the extensions. It shows the [Node.js warning](../README.md#install), because npm only warns about the minimum, unless `engine-strict` is set and the install fails, and Pi does not check it.
4. Write a `pnpm-workspace.yaml` with `autoInstallPeers: false`, because pnpm ignores the `--config.auto-install-peers=false` flag that Pi passes and would otherwise install the Pi host packages and fail on their build scripts.
5. Install a copy outside the workspace with Pi's npm command.
6. Run one print-mode turn of the workspace's Pi CLI (`node_modules/.bin/pi`), not the SDK, with every extension and the offline model from [release-check-provider.ts](../.scripts/release-check-provider.ts). The CLI maps host packages for extensions differently from the SDK. Print mode is the cheapest run that reaches the CLI's extension-load check, since `--help` and `--list-models` exit before it, and it needs a model. An extension that fails to load fails the job.

To inspect the tree, run `node .scripts/build-release.ts`. It writes `.tmp/release` and needs network access for npm.
