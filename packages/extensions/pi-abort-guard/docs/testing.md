# Abort-guard test coverage for maintainers

[Package](../README.md)

## Must not regress

- **High, e2e:** While the agent runs, the first Escape and any Kitty repeat events keep the run active, and a second press within the confirmation window aborts it.
- **High, e2e:** With pi-profiles loaded first and a profile selected, the first Escape keeps the run active and a second press aborts it, while the editor's top border shows the profile name without the working status.

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- The hint imports `keyText()` outside a renderer; it names the configured keys only because Pi's extension loader maps that import to Pi's own copy.
