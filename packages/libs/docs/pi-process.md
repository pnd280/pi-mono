# Shared compile caches for validation launches

[validation/pi-process](../src/validation/pi-process/README.md) · [@pi-mono/libs](../README.md)

Read this when you change the cache setup or debug a slow or inconsistent validation launch. Pi keeps two content-keyed caches of compiled code under its `TMPDIR`: jiti's extension transpiles in `jiti`, and Node's module compile cache in `node-compile-cache`, which `NODE_COMPILE_CACHE` can relocate. Without sharing, every launch in a new workspace compiles Pi and its extensions again.

## How launches share the caches

When `PI_MONO_VALIDATION_COMPILE_CACHES` names a directory from `createCompileCaches`, `createValidationWorkspace` links its `jiti` cache into the new workspace's `tmp` directory, and `createPiLaunch` sets `NODE_COMPILE_CACHE` to its `node-compile-cache` by default. A non-empty `NODE_COMPILE_CACHE` in the supplied environment replaces that default. Pi reads `JITI_FS_CACHE` only as an on/off switch, so the jiti cache needs the link. On Windows the link is a directory junction, which needs no symlink privilege. Launches still get their own `HOME`, `TMPDIR`, and agent directory, so they share only compiled code, never settings, sessions, or other temporary files.

The [Vitest global setup](../src/validation/pi-process/global-setup.ts) in the root [vite.config.ts](../../../vite.config.ts) creates one cache directory under the system temporary directory for each test run, sets the variable for the workers, and removes the directory at teardown. With `PI_MONO_VALIDATION_COMPILE_CACHES` unset, a fresh workspace starts with empty caches unless the caller supplies a populated `NODE_COMPILE_CACHE` directory. A manual launch with `--reuse` can reuse its workspace caches.

## Concurrent launches

Concurrent launches can share the caches:

- jiti uses a cache file only when the file ends with the source-hash marker, which it writes last. A reader therefore ignores a partly written file, and concurrent writers of one file write identical bytes while its source is unchanged.
- Node writes each compile-cache entry to a temporary file, renames it into place, and verifies checksums when it reads an entry.

Edge cases: jiti does not write atomically, so if a loaded source file changes during a run, concurrent writers can leave a cache file that mixes both versions. An interrupted run leaves its cache directory behind, as it does its workspaces.
