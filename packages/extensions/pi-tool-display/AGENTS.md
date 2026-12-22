# [pi-tool-display](README.md) development

- Keep all private Pi access under `src/host/`.
- Adapters and renderers only present their inputs: they persist nothing and change no model context.
- [Implementation constraints](docs/testing.md#implementation-constraints): before editing adapters, rows, host hooks, collection, saved records, or diffs.
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing shell observation, nested codemode facts, or invocation path resolution, and on a Pi upgrade.
