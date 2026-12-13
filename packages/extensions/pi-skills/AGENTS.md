# [pi-skills](README.md) development

- When T3 Code changes its skill-chip hook, update [the hook fixture](validation/t3-input-hook.ts), its [provenance](docs/testing.md#t3-hook-fixture-provenance), and [the suffix reconstruction](src/t3-suffix.ts) in the same change.
- [Implementation constraints](docs/testing.md#implementation-constraints): before editing the input transform, inline suggestions, or the suffix reconstruction.
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing the leading-space guard, and on a Pi upgrade.
