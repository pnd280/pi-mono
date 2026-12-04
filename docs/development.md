# Workspace development

[Workspace overview](../README.md)

## Setup

Complete [workspace setup](../README.md#setup).

## Code and tooling

Vite+ runs formatting, lint, types, and tests through root [vite.config.ts](../vite.config.ts). Lint warnings fail checks. Tests follow the [runner convention](agents/testing.md#runner).

Packages extend the compiler options in [tsconfig.base.json](../tsconfig.base.json). The root [tsconfig.json](../tsconfig.json) applies them to `.scripts/`, the pi-update scripts, and `vite.config.ts`.

Workspace-specific lint rules live in the [lint plugin](../.scripts/lint-plugin.ts), under the `workspace/` prefix. `workspace/no-required-unknown-key` rejects a `z.unknown()` or `z.any()` object key without `.optional()`, because Zod 4 makes that key required.

`workspace/no-comments` enforces the [code comment rule](documentation.md#code-comments).

Must not regress ([testing policy](agents/testing.md#coverage)):

- **High, unit:** The comment model counts only parser comments, never comment-like text in strings, templates, or regular expressions, and never classifies an honoured directive as deletable.
- **High, unit:** The lint rule reports every non-directive comment and no directive.

Design decisions for the release build and the Pi-update checks live in these ADRs:

- [Build and verify the release branch](adr/0001-release-branch-build-and-verification.md): release tree pruning, pnpm peer installs, isolated install, worker thread probes, action pinning, and tag recovery.
- [Check private Pi method fingerprints and lockfile snapshots](adr/0002-pi-update-fingerprint-and-lockfile-checks.md): bundled CLI hashing, Windows probe isolation, and duplicate host package snapshots.

## Focused validation

Run checks from the repository root.

Use `vpr` (`vp run`) with the package's `package.json` name. The [verification workflow](agents/verification.md) gives the `#check` and `#test` commands to run for each changed package. A package's `#check` task runs `vp check .`, which checks formatting, then lints and type-checks the package with the root settings.

To run one-off TypeScript against workspace source, put a `*.test.ts` file in a `.tmp/<probe>/` directory and run `vp test run --root .tmp/<probe> --silent=false`. Plain `node` strips types only, so it rejects workspace code that uses TypeScript-only syntax, such as parameter properties.

Workspace commands:

| Command                  | Scope                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `vpr check`              | `vp check .` (formatting, linting, and type checking), then `docs:check`, `fingerprints:check`, and `lockfile:check`        |
| `vpr docs:check`         | Markdown links, anchors, and documentation conventions checked by [check-docs.ts](../.scripts/check-docs.ts)                |
| `vpr fingerprints:check` | [Host fingerprints](../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints) of private Pi methods |
| `vpr lockfile:check`     | Fails if a Pi host package has multiple lockfile snapshots, or if the workspace lockfile has no Pi host package snapshot    |
| `vpr test`               | All tests in one Vitest invocation                                                                                          |
| `vpr test:count`         | The number of tests in each package, without running them                                                                   |
| `vp check`               | Formatting, linting, and type checking without changing source files                                                        |
| `vp fmt --check`         | Formatting without writes                                                                                                   |
| `vp fmt`                 | Apply formatting                                                                                                            |

## Packages and dependencies

Each package declares its supported imports and dependencies; shared versions come from the workspace catalog.

### Dependencies

Keep shared development tooling and Pi host packages in root `devDependencies`; declare package-specific dependencies locally. Use `workspace:*` for local packages and `catalog:` for external versions in [pnpm-workspace.yaml](../pnpm-workspace.yaml). Pi `peerDependencies` use `catalog:pi-host` to retain host-supplied versions independently of development versions.

Runtime code can import only the host entry points that Pi supplies to installed extensions:

- the `@earendil-works/pi-ai` root, `/compat`, `/models`, `/oauth`, and `/providers/all`
- the roots of `@earendil-works/pi-agent-core`, `@earendil-works/pi-tui`, and `@earendil-works/pi-coding-agent`
- `typebox` with `/compile` and `/value`

Inside the workspace, other subpaths resolve to the development copy in `node_modules`, so lint rejects value imports of them in runtime code. Type imports are allowed, because TypeScript removes them before Pi runs the code. Worker entries get none of these entry points. Lint checks only the entry files, not the modules that they import; the [release check](#release-branch) finds those failures.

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

To release a version, follow the [release procedure](release.md). The job tags the first `release` commit that has a version `v<version>`, if that tag does not exist yet, and pushes the branch and the tag in one atomic push, so a failed push publishes neither. Tags never move, so a tag always names the same build. A push without a version change moves only the branch.

The build includes every package under `packages/` and `packages/extensions/`, so a new extension needs no release change. It runs these steps:

1. Pack each package with `pnpm pack`, which replaces the `workspace:` and `catalog:` specifiers that npm rejects.
2. Remove tests, `validation/` fixtures, `AGENTS.md`, `tsconfig.json`, scripts, development dependencies, and the `exports` entries that point at removed files.
3. Copy [node-engine-notice.ts](../.scripts/node-engine-notice.ts) to the release root and list it first among the extensions. On a Node.js version below the root `engines.node` minimum, it shows one startup notice with the required and the running version, because npm only warns about the minimum, unless `engine-strict` is set and the install fails, and Pi does not check it.
4. Install a copy outside the workspace with Pi's npm command.
5. Start the Pi CLI with every extension and an offline model. An extension that fails to load fails the job, and so does a worker thread that does not start and answer in the installed copy.

Must not regress ([testing policy](agents/testing.md#coverage)):

- **High, e2e:** In an installed copy of the release tree, the bounded-diff and pi-prompt-manager collection workers start and return a result. Otherwise, pi-tool-display shows diffs only from native edit patches: `write` calls and edits without a valid patch show none. pi-prompt-manager can't read or write collections of 1 MiB or more.

To inspect the tree, run `node .scripts/build-release.ts`. It writes `.tmp/release` and needs network access for npm.
