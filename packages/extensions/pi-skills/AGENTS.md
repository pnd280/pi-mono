# [pi-skills](README.md) development

## Constraints

- Register input behaviour only through the input chain (`@pi-mono/libs/input-chain`), as one transform that removes T3 Code's skill blocks before it expands references, because the block reconstruction reads the unexpanded chips.
- Compose the editor wrapper with an earlier extension's editor factory.
- Keep inline skill suggestions' prefix slash-less: Pi's editor submits on **Enter** for a `/` prefix on the first line, and lays out the list by the prefix.
- Strip skill files with Pi's own `stripFrontmatter` in [the suffix reconstruction](src/t3-suffix.ts), as T3 Code's hook does; any other stripping stops the blocks from matching.
- Mirror T3 Code's hook at the commit recorded in [hook fixture provenance](docs/adr/0001-t3-hook-fixture-provenance.md#hook-fixture-provenance) (copied in [the hook fixture](validation/t3-input-hook.ts)). When T3 Code changes its hook, update the fixture, provenance record, and suffix reconstruction in the same change.
- Run the [terminal checks](docs/testing.md#manual-checks) after a Pi update: the `/` trigger relies on Pi's editor opening its own picker only at the message start and re-requesting completion while the picker is open, which no fingerprint or test covers.
- The leading-space guard in `src/skill-reference.ts` assumes that Pi runs input handlers before its native skill insertion, which starts only at a leading `/skill:<name>` followed by a space or the end, and before prompt-template expansion, which ends the name at any whitespace; recheck it on a Pi upgrade.
