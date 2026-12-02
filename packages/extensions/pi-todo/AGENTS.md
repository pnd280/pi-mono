# [pi-todo](README.md) development

## Constraints

- Publish activity through the [working-message coordinator](../../libs/src/working-message/README.md), never directly to Pi.

## Design decisions

- [Treat todo metadata and saved snapshots as untrusted](docs/adr/0001-treat-metadata-and-snapshots-as-untrusted.md): metadata depth, prototype, and terminal-control safety, and replay size budgets.
