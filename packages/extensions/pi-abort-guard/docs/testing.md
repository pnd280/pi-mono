# Abort-guard test coverage for maintainers

[Package](../README.md)

## Must not regress

- **High, e2e:** While the agent runs, the first Escape and any Kitty repeat events keep the run active, and a second press within the confirmation window aborts it.
- **High, e2e:** With pi-profiles loaded first and a profile selected, the first Escape keeps the run active and a second press aborts it, while the editor's top border shows the profile name without the working status.
