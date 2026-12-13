# Nested instructions test coverage for maintainers

[pi-nested-instructions](../README.md)

## Must not regress

- **Critical, e2e:** In an untrusted project, no nested skill is registered or listed.
- **Critical, integration:** The skill search never enters a symlinked directory and accepts no skill folder that resolves outside the working directory.
- **Critical, integration:** Inferred scopes stay strictly inside the lexical working directory and never include the ancestors of a symlink target.
- **High, integration:** A symlinked instruction file loads as one notice at its lexical path.
- **High, e2e:** In a trusted project, `/skill:<name>` loads a nested skill from the first prompt, and the system prompt never lists nested skills.
- **High, e2e:** After a tool call reaches a directory, the next request holds its instruction notice and then its skill listing, directly after the tool result.
- **High, e2e:** After `/reload`, the next request holds an updated notice with the changed instruction file and an updated listing with the changed skills.
