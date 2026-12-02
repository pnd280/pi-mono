# [pi-t3-skills](README.md) development

## Constraints

- Register input behaviour only through the [input chain](../../libs/src/input-chain/README.md), as two transforms of one participant.
- Mirror T3 Code's hook at the commit recorded in [hook fixture provenance](docs/adr/0001-t3-hook-fixture-provenance.md#hook-fixture-provenance) (copied in [the hook fixture](validation/t3-input-hook.ts)). When T3 Code changes its hook, update the fixture, provenance record, and suffix reconstruction in the same change.

## References

- [T3 hook fixture provenance](docs/adr/0001-t3-hook-fixture-provenance.md): upstream hook provenance.
