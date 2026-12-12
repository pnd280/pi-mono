# T3 hook fixture provenance

[pi-skills](../../README.md) · [Test coverage](../testing.md)

The pi-skills tests run against a copy of the `input` hook through which T3 Code appends `<skill>` blocks for `$<name>` chips. This decision records the upstream source of that hook fixture.

## Problem

The tests compare against a copy of T3 Code's hook, which must stay traceable to its upstream commit and licence.

## Decision

### Hook fixture provenance

- `t3InputHook` in [the T3 hook validation fixture](../../validation/t3-input-hook.ts) is a verbatim copy (differing only in formatting, in omitting upstream comments, and in carrying a local lint directive and a TypeScript error expectation) of T3 Code's skill-chip `input` hook, un-escaped from the template string in `packages/provider-pi/src/server/mcpExtensionSource.ts` at [T3 Code commit `8b44f42b14c8e273156474a924ccf29680dd7857`](https://github.com/pingdotgg/t3code/blob/8b44f42b14c8e273156474a924ccf29680dd7857/packages/provider-pi/src/server/mcpExtensionSource.ts). T3 Code is MIT licensed, and the notice below covers the fixture and [the suffix reconstruction](../../src/t3-suffix.ts), which follows the hook line by line.

### Licence notice

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
