# [pi-prompt-manager](README.md) development

## Constraints

- Register input, startup shortcuts, and shutdown only through the [input chain](../../libs/src/input-chain/index.ts) and the [lifecycle coordinator](../../libs/src/lifecycle/index.ts).

## References

- [Private-file integration](src/private-files/README.md): filesystem storage and transaction contracts.
- [Validation](docs/validation.md): checks, including conditional terminal and platform scenarios for clipboard, interaction, and privacy changes.
- [Preserve prompt data and keep it out of diagnostics](docs/adr/0003-preserve-prompt-data-and-keep-it-out-of-diagnostics.md): what must survive a save, and what diagnostics must never contain.
