# [pi-tool-display](README.md) development

Before you change a host hook, collection, saved records, or diff work, read the matching [architecture decision](docs/adr/).

## Constraints

- Keep all private Pi access under `src/host/`.
- Presentation never changes tool execution: a wrapped native `execute()` forwards its arguments and returns Pi's result or error unchanged, and observation work in it must not throw.
- Adapters and renderers must not run tools, read files, persist data, change model context, or modify borrowed arguments and results.
- Select an adapter only from verified provenance and the parameter structure it needs (types, required fields, strictness); never from tool names or output text alone, and never by fingerprinting a whole schema, because provider projection drops bounds and descriptions.
- A throwing adapter callback makes the whole call generic for as long as it keeps that adapter; never mix specialised and generic data in one card.
- Grouped calls and notices stay in their original Pi rows. Draw row chrome and its click targets together in `layoutRow` (`src/rendering/row-layout.ts`).
- Keep diagnostics and images attached to their source call in every mode.

## Unfingerprinted Pi behaviour

- `src/observation/native.ts` tells a shell abort from a timeout only by the error messages `aborted` and `timeout:<seconds>` from Pi's local Bash and PowerShell backends.
- Nested codemode facts rely on Pi joining a nested call's ID to its caller's as `<caller ID>/<n>`.
