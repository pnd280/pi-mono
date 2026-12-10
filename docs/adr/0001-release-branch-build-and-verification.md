# Build and verify the release branch

[Workspace overview](../../README.md) · [Workspace development](../development.md#release-branch)

This decision covers the release build and its verification, the workflows' action pins, and version tag recovery. It leaves GitHub Actions publication, branch protection, and release tagging in [release branch](../development.md#release-branch) and [release a version](../release.md) unchanged.

## Problem

Users install the workspace through Pi's `pi install git:…` flow with npm, pnpm, or Bun. Pi maps host packages differently in the bundled CLI than in the SDK. A release check inside the workspace or through the SDK alone would miss broken inter-package links, pruned runtime imports, or incompatible package-manager installs in a user's copy. A release run that fails to push its tag, or an action whose tag moves, could also break or lose a release.

## Decision

### Release tree pruning

- When [build-release.ts](../../.scripts/build-release.ts) builds `.tmp/release` from the workspace packages, `prune` removes `.test.ts` files, `test-fixture.ts`, `AGENTS.md`, `tsconfig.json`, and `validation/` directories from each unpacked package. This removal relies on the `boundaries/dependencies` rule in [vite.config.ts](../../vite.config.ts), which forbids runtime modules from importing tests, test fixtures, or validation fixtures; weakening that rule would allow pruning to break runtime imports.
- The build then removes from each package manifest the `exports` entries whose targets the same rule prunes, such as the `./validation/*` entry points of `@pi-mono/libs`, so that no released manifest names a missing file.

### Package manager manifests

- The generated `pnpm-workspace.yaml` sets `autoInstallPeers: false` alongside `linkWorkspacePackages: true`. pnpm 12 ignores the `--config.auto-install-peers=false` flag that Pi passes, which otherwise causes pnpm to install Pi host packages and fail on their build scripts.

### Isolated install and CLI load check

- After writing `.tmp/release`, [build-release.ts](../../.scripts/build-release.ts) copies the tree to a temporary directory outside the workspace and starts the workspace's Pi CLI binary (`node_modules/.bin/pi`) on it rather than the SDK, because the CLI maps host packages for extensions differently from the SDK and exits non-zero when any extension fails to load.
- The check passes [release-check-provider.ts](../../.scripts/release-check-provider.ts) as a second `-e` extension alongside the installed release tree and runs a print-mode turn. Its `releaseCheckProvider` registers an offline `fauxProvider` model that answers `"ok"`, because `--help` and `--list-models` exit zero before the CLI checks for extension-load errors, and print mode, which does reach that check, also exits non-zero when it has no model, so a good release would fail without credentials.

### Workflow actions and tag recovery

- [check.yml](../../.github/workflows/check.yml), which runs the checks, and [release.yml](../../.github/workflows/release.yml), which publishes the release tree, pin their actions to commits, so a moved action tag cannot change the code CI runs.
- When the build tree matches the `release` branch, the `release` job still pushes the version tag if that tag is missing. A rerun then adds a tag that an earlier run did not push, without a new `release` commit.
