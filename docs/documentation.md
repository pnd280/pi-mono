# Documentation conventions

[Workspace development](development.md)

Document only what a reader cannot recover from the code. Every statement must stay true of the code; update or delete it in the same change. Write skills, `AGENTS.md` files, and docs under `docs/agents/` to [writing for agents](../.agents/skills/_vendored/writing-for-agents/SKILL.md). Use British spelling in prose.

## Package documents

A package has at most these documents:

| Document          | Holds                                                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`       | For users: what the package does, its settings with defaults, its commands and keys, and the limits a user will hit. No internals.                                         |
| `AGENTS.md`       | Optional. Only constraints an agent would otherwise break, a line or two each, including reliance on private Pi behaviour that no fingerprint, test, or type check covers. |
| `docs/adr/*.md`   | Optional. One per decision that still governs the code and whose reason cannot be read from it.                                                                            |
| `docs/testing.md` | Optional. A terse list of invariants that must not regress, and manual checks.                                                                                             |

Do not write glossaries, internals or design documents, Pi compatibility diaries, or Markdown next to source files. A link into another package goes only to its `README.md`.

An extension README shows every user setting in one `jsonc` block, with each comment on a line of its own, and says that readers must remove the comments, because Pi reads `settings.json` as plain JSON. `vpr docs:check` parses these blocks.

## Pi documentation links

Agent docs (`AGENTS.md` and `docs/agents/`) may link the installed Pi documentation under `node_modules`, which matches the workspace's Pi version. Docs for people link the published pages at `https://pi.dev/docs/latest/<page>`, because `node_modules` doesn't exist on GitHub or before setup.

## Code comments

Source files hold no comments except directives that a tool reads, such as lint suppressions and TypeScript pragmas; the [`workspace/no-comments` lint rule](../.scripts/no-comments-rule.ts) enforces this. Give a directive its reason after `--` where the tool supports it.

A reason that the code cannot carry goes in an ADR under the owning package's `docs/adr/`, or the root `docs/adr/` for workspace tooling, only when all three hold:

1. It is a real choice: a competent maintainer could reasonably have done it another way.
2. Undoing it unknowingly is costly: data loss, a security or privacy exposure, a hang or leak, a race, breakage on a Pi update or another platform, a broken contract between packages or with a persisted format, or a crossed architectural boundary.
3. The reason is not recoverable from the code, its names and types, its tests, or existing docs.

An ADR has a title that states the decision, `## Problem`, and `## Decision` with one bullet per decision and its reason. Delete an ADR when its decision no longer governs the code. Always record the source, URL, licence, and copyright line of copied code.
