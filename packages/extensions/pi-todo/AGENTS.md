# [pi-todo](README.md) development

- Publish activity through the working-message coordinator (`@pi-mono/libs/working-message`), never directly to Pi.
- Treat todo metadata and saved snapshots as untrusted; read [ADR 0001](docs/adr/0001-treat-metadata-and-snapshots-as-untrusted.md) before changing parsing, merging, or replay.
