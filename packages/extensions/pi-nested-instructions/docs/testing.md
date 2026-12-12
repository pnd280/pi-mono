# Nested instructions test coverage for maintainers

[pi-nested-instructions](../README.md)

## Must not regress

- **Critical, e2e:** In an untrusted project, no nested skill is registered or listed.
- **Critical, integration:** The skill search never enters a symlinked directory and accepts no skill folder that resolves outside the working directory.
- **Critical, integration:** Inferred scopes stay strictly inside the lexical working directory and never include the ancestors of a symlink target.
- **High, integration:** A symlinked instruction file loads as one notice at its lexical path.

## Manual checks

Setup: a trusted project with `pkg/AGENTS.md` and a skill in `pkg/.agents/skills/demo/SKILL.md`, run once with and once without pi-tool-display.

| Do                                        | Expect                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Type `/skill:` before the first prompt.   | The completion lists `demo`.                                                                       |
| Ask the model to read a file in `pkg/`.   | A notice with `pkg/AGENTS.md` and a skill listing with `demo` follow the tool call, in that order. |
| Edit `pkg/AGENTS.md`, then run `/reload`. | An updated notice with the new text appears.                                                       |
