# Skill-reference test coverage for maintainers

[Package](../README.md)

[The host test](../src/index.test.ts) sends prompts through a real SDK session, with a [copy of T3 Code's hook](#t3-hook-fixture-provenance) for skill chips. Pi owns skill-file discovery, content loading, undo, persistence, queueing, and fuzzy scoring.

## Must not regress

- **Critical, e2e:** A project `expansionFormat` overrides the global one only when Pi trusts the project.
- **High, e2e:** With skill commands on and a format that starts with `{command}`, typed and already-formatted `/skill:<name>` references reach the provider as the formatted reference with a leading space, and the skill body never enters provider context.
- **High, e2e:** With `T3_PI_MCP_EXTENSION_PATH` set and T3 Code's hook loaded before or after this extension, a `$<name>` chip reaches the provider as the formatted reference, and neither the provider request nor the saved session contains T3 Code's `<skill` block. User text that resembles a skill block before T3 Code's blocks survives.
- **High, e2e:** Typing `/` at a token start mid-prompt or at the start of a later line opens a completion list of skills only, and the text typed after `/` filters it.
- **High, e2e:** After `and/or`, after `/` followed by a space, and after deleting the `/`, no completion list is open and no file list appears.
- **High, e2e:** With the skill picker closed, **Tab** on a path token that starts with `/` completes the path.
- **High, e2e:** **Tab** after `/skill:<partial>` mid-prompt or at the start of a later line completes the skill name.
- **High, e2e:** Accepting a skill suggestion with **Enter** or **Tab**, also after `/skill:` at the start of the prompt, inserts `/skill:<name>` and a space and submits nothing.
- **High, e2e:** File (`./sam`), attachment (`@sam`), native command (`/settings`), extension command (`/fixture`), and another extension's provider (`#fi`) completion still complete.

## Not tested

- Other formats, chip matching outside the invariants above, inactivity without `T3_PI_MCP_EXTENSION_PATH`, prompt-template interaction, and reload behaviour are below the severity bar.

## Implementation constraints

The code cannot carry these reasons.

- One input transform removes T3 Code's skill blocks and then expands references, in that order, because the block reconstruction reads the unexpanded chips.
- The prefix of inline skill suggestions is slash-less: Pi's editor submits on **Enter** for a `/` prefix on the first line, and lays out the list by the prefix.
- [The suffix reconstruction](../src/t3-suffix.ts) strips skill files with Pi's own `stripFrontmatter`, as T3 Code's hook does; any other stripping stops the blocks from matching.

## Recheck on a Pi upgrade

No fingerprint or type check covers this reliance on private Pi behaviour, and no test covers its prompt-template half.

- The leading-space guard in `src/skill-reference.ts` assumes that Pi runs input handlers before its native skill insertion, which starts only at a leading `/skill:<name>` followed by a space or the end, and before prompt-template expansion, which ends the name at any whitespace.

## T3 hook fixture provenance

`t3InputHook` in [the hook fixture](../validation/t3-input-hook.ts) is T3 Code's skill-chip `input` hook, un-escaped from the template string in `packages/provider-pi/src/server/mcpExtensionSource.ts` at [T3 Code commit `8b44f42b14c8e273156474a924ccf29680dd7857`](https://github.com/pingdotgg/t3code/blob/8b44f42b14c8e273156474a924ccf29680dd7857/packages/provider-pi/src/server/mcpExtensionSource.ts). It differs only in formatting, omitted upstream comments, a lint directive, and a TypeScript error expectation. [The suffix reconstruction](../src/t3-suffix.ts) follows the hook line by line. The notice below covers both:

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
