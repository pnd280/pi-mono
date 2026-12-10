# Nested instruction test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage) · [Glossary](../GLOSSARY.md)

This package tests the trust and symlink boundaries of instruction discovery and [nested skill](../GLOSSARY.md#discovery) registration; libs and utils own shared algorithms, and the [pi-tool-display adapter](../../pi-tool-display/src/adapters/pi-nested-instructions/README.md) owns rendering.

## Must not regress

The e2e check drives a Pi host with an untrusted project. Integration checks use real instruction files, skill folders, and symlinks without a host.

- **Critical, e2e:** In an untrusted project, no nested skill is registered or listed.
- **Critical, integration:** The startup skill search never enters a symlinked directory and accepts no skill folder that resolves outside cwd.
- **Critical, integration:** Inferred scopes stay strictly inside the lexical cwd and never include symlink-target ancestor scopes.
- **Critical, integration:** A symlinked instruction file loads as one notice at its lexical path, without instructions from its destination's ancestors.

## Not tested

- Nested-input delivery, [read-marker](../GLOSSARY.md#discovery) and notice lifetime across context edits, compaction, and branch navigation, refresh, notice bodies and metadata, nested skill registration and listings in trusted projects, the home-directory limit of the skill search, and unchanged native instruction loading are below the severity bar. The [compatibility checklist](pi-compatibility.md#session) covers the host wiring.
- File selection order, the [scope glob helpers](../src/scope-globs.ts), and Bash input inference cases outside the invariants above are below the severity bar. Inference rejects unsupported syntax by design, as the [Bash inference rules](input-discovery.md#bash-inference) state.
- Pi's default notice renderer when discovery loads alone is below the severity bar.
- Pi owns its `/skill:<name>` command for nested skills, pi-skills owns inline `/skill:<name>` references and their completion, and pi-t3-skills owns its chip rewrite.
- The order of skill folders, which decides name collisions, the ignore-file rules of the skill search, and the wording of skill listings are below the severity bar.
- Arbitrary shell evaluation is not tested because discovery never runs commands.
- Real provider calls are not tested because the e2e check runs offline with the faux provider.
- Byte equality of direct reads is not tested because discovery is input-only, and wildcards never prove which instruction file a tool read.
- Temporary message filtering by other extensions and final provider-payload rewrites are not tested because they are outside the canonical session projection.
