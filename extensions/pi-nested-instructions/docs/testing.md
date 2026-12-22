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

## Implementation constraints

The code cannot carry these reasons.

- Pi has no API to register a skill mid-session, so every nested skill folder is registered once through `resources_discover`, removed from each run's prompt in `before_agent_start` (except skills Pi loaded itself), and announced in skill listings.
- Listings are built only with Pi's `loadSkillsFromDir` and the `indirect` format of `formatSkillsForPrompt`, so parsing and the list format stay Pi's.
- Refresh messages commit at lifecycle rank `100`, below pi-profiles' `200`, so they precede its startup entries.
- A notice or listing counts only while the projected session still holds a message with its `messageDigest`; metadata alone is never trusted.

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- The instruction filename order in `storage.ts` and the skip rules of the skill search (dot directories, `node_modules`, the three ignore files) equal Pi's native loaders.
- `nativePath` in `src/scopes.ts` takes a tool's `path` as written, as Pi's file tools try it first (`readCandidates` in `core/tools/path-utils.js`). When only one of Pi's spelling variants exists, such as Unicode spaces as plain ones or a macOS screenshot name, Pi reads the variant, while scope inference still follows the path as written.
