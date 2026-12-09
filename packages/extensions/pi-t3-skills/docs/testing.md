# T3 skill-chip test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests its format-setting wiring and the removal of T3 Code's skill blocks with a verbatim copy of T3 Code's hook. [@pi-mono/libs](../../../libs/docs/testing.md) owns the scope policy of the format setting, and Pi owns skill discovery and settings trust.

## Must not regress

- **Critical, e2e:** A project format for `ext.pi-t3-skills` overrides the global format only when Pi trusts the project.
- **High, e2e:** With T3 Code's hook loaded before or after this extension, also with pi-skills loaded after T3 Code's hook, a `$<name>` chip reaches the provider as the formatted reference, and neither the provider request nor the saved session contains T3 Code's `<skill` block. User-authored text that resembles a skill block before T3 Code's suffix survives in both.

## Not tested

- Inactivity without `T3_PI_MCP_EXTENSION_PATH`, and the default format are below the severity bar.
- Format reloads on `/reload` and chip matching cases outside the invariants above are below the severity bar.
