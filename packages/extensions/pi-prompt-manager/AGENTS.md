# [pi-prompt-manager](README.md) development

## Constraints

- Register input, startup shortcuts, and shutdown only through the [input chain](../../libs/src/input-chain/README.md) and the [lifecycle coordinator](../../libs/src/lifecycle/README.md).

## References

- [Private-file integration](src/private-files/README.md): filesystem storage and transaction contracts.
- [Validation](docs/validation.md): checks, including conditional terminal and platform scenarios for clipboard, interaction, and privacy changes.
- [Private-file descriptor checks and commit draining](docs/adr/0002-private-file-descriptor-checks-and-commit-draining.md): descriptor checks and commit draining invariants.
- [Preserve prompt data and keep it out of diagnostics](docs/adr/0003-preserve-prompt-data-and-keep-it-out-of-diagnostics.md): what must survive a save, and what diagnostics must never contain.
