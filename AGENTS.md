# Workspace development

Treat every change as greenfield: make breaking changes directly, and delete what they supersede, including legacy support, fallbacks, and their notices and scripts. Keep compatibility only when the user explicitly asks for it.

## Working agreement

- Update affected consumers, tests, and docs in the same change.
- Before you change code or tests, read the [testing policy](docs/agents/testing.md); it decides which tests to run, add, or remove.
- Before you report a change as done, complete the [verification workflow](docs/agents/verification.md).
- Keep temporary artifacts in `.tmp/`, except [mutable filesystem fixtures](docs/agents/testing.md#filesystem-fixtures), which use the system temporary directory.

## Task references

- [Code organisation and reuse](docs/agents/architecture.md): implementing or refactoring behaviour, or sharing it between packages.
- [Development](docs/development.md): running checks, editing TypeScript or tooling, configuring packages, or updating dependencies.
- [Pi API contracts](docs/agents/pi-apis.md): changing Pi behaviour or using Pi APIs (patching Pi, gating a host hook, naming a custom entry or message, or notifying the user).
- [Runtime validation](docs/agents/runtime-validation.md): validating configuration, persisted JSON, external data, or tool parameters.
- [Documentation conventions](docs/documentation.md): writing or editing docs, including `AGENTS.md`.
