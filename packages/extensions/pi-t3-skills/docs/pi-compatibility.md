# Pi compatibility for maintainers

[pi-t3-skills](../README.md)

> Last verified against Pi 1.8.0 with the offline tests and a source review of the Pi 1.7.0 to 1.8.0 changes to the contracts below. Not covered: terminal runs, and a live T3 Code install, including the hook of a T3 Code commit other than the one the [hook fixture](adr/0001-t3-hook-fixture-provenance.md#hook-fixture-provenance) copies.

## Checklist

Only the Pi contracts are listed here. T3 Code's hook, its `T3_PI_MCP_EXTENSION_PATH` variable, and the text of its skill blocks are T3 Code's contract, which the [hook fixture provenance](adr/0001-t3-hook-fixture-provenance.md#hook-fixture-provenance) tracks.

### Input transforms

The [extension](../src/index.ts) uses the [shared transform ranks](../../../libs/src/input-chain/order.md#recommended-ranks). The libs [coordinator checks](../../../libs/docs/pi-compatibility.md#coordinators) own the `input` chain and error semantics, and the utils [checklist](../../../utils/docs/pi-compatibility.md#checklist) owns the order of input handlers before native skill insertion and prompt-template expansion, and the native-insertion rule that the [suffix reconstruction](../src/t3-suffix.ts) uses to decide which skill block to omit. The e2e test covers T3 Code's hook loaded before and after this extension.

- [ ] Steering and follow-up messages, also those queued by `prompt()` during a run, pass through the `input` handlers before Pi queues them.

If Pi stops passing transformed text to later handlers, the blocks stay when T3 Code's hook runs first. If the native insertion rule changes, T3 Code's hook and the reconstruction can disagree about the leading skill, and the [blocks stay](rules.md#skill-blocks).

### Skill commands

[Suffix reconstruction](../src/t3-suffix.ts) and chip matching read Pi's command list, and the reconstruction reads each skill file again to compare the end of the prompt byte for byte.

- [ ] `pi.getCommands()` lists each loaded skill with `source: "skill"`, `name: "skill:<name>"`, and `sourceInfo.path` set to the skill file path, which Pi's native insertion also puts in `location`.
- [ ] The package root still exports `stripFrontmatter`, which returns the text after the frontmatter with a BOM removed and line endings changed to `\n`, trimmed when the file has frontmatter.
- [ ] Pi's extension loader still maps `@earendil-works/pi-coding-agent` to Pi's own copy, so this extension and T3 Code's hook get the same `stripFrontmatter`.

If the command shape changes, chips stop matching and stay unchanged. If the two `stripFrontmatter` results differ, the end of the prompt is no exact match, and the blocks stay.

### Settings

The [skill-reference settings library](../../../libs/src/skill-reference-settings/README.md) loads the `ext.pi-t3-skills` format on `session_start`.

- [ ] `session_start` handlers receive `ctx.cwd` and `ctx.isProjectTrusted()` for the session's current directory and trust decision.

## Limitations

The extension uses only public Pi APIs, with no host patches. It reads `T3_PI_MCP_EXTENSION_PATH` in its factory, as the [activation rules](rules.md#activation) describe.

- In Pi 1.8.0, T3 Code's blocks copy the text of Pi's native `<skill>` block, but the reconstruction matches T3 Code's hook, not Pi's `_expandSkillCommand`. A change to Pi's block alone doesn't affect the extension.
- If two `prompt()` calls reach an idle session in the same tick and one starts a run while the other prepares, Pi 1.8.0 queues the waiting prompt only if it specifies `streamingBehavior` as `"steer"` or `"followUp"`; otherwise it fails with "Agent is already processing". The input hooks run before the prompt is queued (`prompt` and `_preparePrompt` in `agent-session.js`), so the transforms apply to the queued prompt. No test of this package covers it.
