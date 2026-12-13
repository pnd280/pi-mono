# [pi-smart-compact](README.md) development

- An invalid or unreadable settings section makes `compact` unavailable instead of being left out: dropping it could route the summary, and the conversation text, to a provider that the user did not choose.
- Keep summary routing inside Pi's own summariser through the private hooks. Before replacing a hook, read what each public route breaks in the [implementation constraints](docs/testing.md#implementation-constraints).
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing how a summary's trigger is classified, and on a Pi upgrade.
