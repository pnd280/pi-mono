# Check private Pi method fingerprints and lockfile snapshots

[Workspace development](../development.md#focused-validation) · [Host fingerprints](../../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints)

## Problem

Several extensions hook or call private Pi methods whose compiled source differs between the unbundled workspace API build and the minified bundled CLI build. The fingerprint checker must hash the bundled CLI itself, which means starting Pi, without reading the user's credentials, extensions, or project resources. Updating Pi can also leave duplicate peer variants of a Pi host package in `pnpm-lock.yaml`.

## Decision

### Bundled CLI hashing

- The fingerprint checker in [fingerprints.ts](../../.agents/skills/pi-update/scripts/fingerprints.ts) hashes every declared private Pi method in both the workspace API build and the bundled CLI build. It must stay a TypeScript file rather than `.mjs`. When the bundled Pi CLI loads a `.ts` extension, it maps `@earendil-works/*` imports to its own bundled classes, whereas it loads `.mjs` files natively through Node, which would import the workspace API build in both runs and hash the API build twice instead of hashing the bundled CLI.

### Probe isolation on Windows

- The probe runs Pi with a temporary home directory so that it cannot read the user's credentials, extensions, or project resources. `fingerprintProbe` sets `USERPROFILE` to the temporary home directory and preserves `SystemRoot` from the parent environment because `os.homedir()` reads `USERPROFILE` rather than `HOME` on Windows, and Node requires `SystemRoot` there.

### Host package lockfile snapshots

- The lockfile checker [host-snapshots.ts](../../.agents/skills/pi-update/scripts/host-snapshots.ts) guards against duplicate installations of Pi host packages: it fails when `pnpm-lock.yaml` contains more than one snapshot for any Pi host package, because a second snapshot, such as a stale peer variant left behind by `vp update`, installs a second copy of that package and breaks `instanceof` checks and shared module state between workspace packages and Pi.
