# Lazy import

[Library index](../../README.md#usage)

Load a module on first use instead of at extension startup. [`lazyImport`](index.ts) (`@pi-mono/libs/lazy-import`) wraps a caller's `import()` thunk and shares one promise between every use.

## Behaviour

- The first call starts `load`; every later call, including a concurrent one, returns the same promise. Under Pi's jiti loader, a second concurrent `import()` of the same module can return a module that is still evaluating.
- A rejected load stays rejected; the loader does not retry.

## Usage

```ts
import { lazyImport } from "@pi-mono/libs/lazy-import";

const loadMenu = lazyImport(() => import("./menu.ts"));

const { openMenu } = await loadMenu();
```

Several modules load together with `Promise.all` inside the thunk.

## Caller responsibilities

- Keep the `import()` call in the thunk, so the bundler and Pi see the module boundary at the call site.
- Own cancellation and session state: check them after the promise settles.
