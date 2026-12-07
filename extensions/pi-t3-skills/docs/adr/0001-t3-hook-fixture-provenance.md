# T3 hook fixture provenance

[pi-t3-skills](../../README.md) · [T3 skill-chip rules](../rules.md)

The pi-t3-skills tests run against a copy of the `input` hook through which T3 Code appends `<skill>` blocks for `$<name>` chips. This decision records the upstream source of that hook fixture.

## Problem

The tests compare against a copy of T3 Code's hook, which must stay traceable to its upstream commit and licence.

## Decision

### Hook fixture provenance

In [the T3 hook validation fixture](../../validation/t3-input-hook.ts), `t3InputHook` preserves an exact upstream reference for offline e2e testing.

- `t3InputHook` is a verbatim copy (differing only in formatting, in omitting upstream comments, and in carrying a local lint directive and a TypeScript error expectation) of T3 Code's skill-chip `input` hook, un-escaped from the template string in `packages/provider-pi/src/server/mcpExtensionSource.ts` at [T3 Code commit `8b44f42b14c8e273156474a924ccf29680dd7857`](https://github.com/pingdotgg/t3code/blob/8b44f42b14c8e273156474a924ccf29680dd7857/packages/provider-pi/src/server/mcpExtensionSource.ts). T3 Code is MIT licensed: Copyright (c) 2026 T3 Tools Inc.
