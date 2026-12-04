# Build and verify the release branch

[Workspace overview](../../README.md) · [Workspace development](../development.md#release-branch)

This decision covers how the release build prunes the release tree, configures pnpm, verifies an isolated installed copy through Pi's CLI and worker thread probes, and how the workflows pin their actions and recover a missing version tag. It leaves GitHub Actions publication, branch protection, and release tagging in [release branch](../development.md#release-branch) and [release a version](../release.md) unchanged.

## Problem

Users install the workspace through Pi's `pi install git:…` flow with npm, pnpm, or Bun. Pi maps host packages differently in the bundled CLI than in the SDK, and does not run worker threads through its extension loader. A release check inside the workspace or through the SDK alone would miss broken inter-package links, pruned runtime imports, incompatible package-manager installs, or worker threads that fail to start in a user's copy. A release run that fails to push its tag, or an action whose tag moves, could also break or lose a release.

## Decision

### Release tree pruning

The release script in [build-release.ts](../../.scripts/build-release.ts) builds `.tmp/release` from the workspace packages.

- `prune` removes `.test.ts` files, `test-fixture.ts`, `AGENTS.md`, `tsconfig.json`, and `validation/` directories from each unpacked package. This removal relies on the `boundaries/dependencies` rule in [vite.config.ts](../../vite.config.ts), which forbids runtime modules from importing tests, test fixtures, or validation fixtures; weakening that rule would allow pruning to break runtime imports.
- The build then removes from each package manifest the `exports` entries whose targets the same rule prunes, such as the `./validation/*` entry points of `@pi-mono/libs`, so that no released manifest names a missing file.

### Package manager manifests

- The generated `pnpm-workspace.yaml` sets `autoInstallPeers: false` alongside `linkWorkspacePackages: true`. pnpm 12 ignores the `--config.auto-install-peers=false` flag that Pi passes, which otherwise causes pnpm to install Pi host packages and fail on their build scripts.

### Isolated install and CLI load check

After writing `.tmp/release`, [build-release.ts](../../.scripts/build-release.ts) copies the tree to a temporary directory outside the workspace and verifies it through Pi's CLI.

- The check starts the workspace's Pi CLI binary (`node_modules/.bin/pi`) rather than the SDK because the CLI maps host packages for extensions differently from the SDK and exits non-zero when any extension fails to load.

### Worker thread probes

The check passes [release-check-provider.ts](../../.scripts/release-check-provider.ts) as a second `-e` extension alongside the installed release tree.

- In the [release branch verification step](../development.md#release-branch), `releaseCheckProvider` registers an offline `fauxProvider` model so that the Pi CLI can load every release extension and complete a print-mode turn without credentials or network access. It answers `"ok"` only after both the `bounded-diff` and `pi-prompt-manager` collection worker threads start and return `{ status: "ready" }` in the installed tree, because Node loads worker files directly without Pi's loader or host packages and Pi's print mode never starts those workers on its own.
- `probeWorkers` passes `readCollectionAsync` the empty history document `{ version: 1, cwd, entries: [] }` (the same document that `readCollection` returns for a missing file) padded with spaces to 2 MiB (`2 * 1024 * 1024` bytes). The payload must be at least `workerThreshold` (1 MiB) in [processing.ts](../../packages/extensions/pi-prompt-manager/src/storage/processing.ts), because `readCollectionAsync` runs inputs below that size on the main thread, where they would not exercise the collection worker.

### Workflow actions and tag recovery

The workflows [check.yml](../../.github/workflows/check.yml) and [release.yml](../../.github/workflows/release.yml) run the checks and publish the release tree.

- Both workflows pin `actions/checkout` to `11d5960a326750d5838078e36cf38b85af677262` and `actions/setup-node` to `49933ea5288caeca8642d1e84afbd3f7d6820020`, the commits of their `v4.4.0` tags. A tag can move to other code, while a commit always names the same code.
- When the build tree matches the `release` branch, the `release` job still pushes the version tag if that tag is missing. A rerun then adds a tag that an earlier run did not push, without a new `release` commit.
