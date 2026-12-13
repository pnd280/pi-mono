# Documentation conventions

[Workspace development](development.md)

Document only what a reader cannot recover from the code. Every statement must stay true of the code; update or delete it in the same change. Write skills, `AGENTS.md` files, and docs under `docs/agents/` to [writing for agents](../.agents/skills/_vendored/writing-for-agents/SKILL.md). Use British spelling in prose.

## Package documents

A package has at most these documents:

| Document          | Holds                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `README.md`       | For users: what the package does, its settings with defaults, its commands and keys, and the limits a user will hit. No internals.                                                                                                                                                                                       |
| `AGENTS.md`       | Optional. Only what an agent must know before it edits anything in the package, a line or two each, and pointers that say when to read a document.                                                                                                                                                                       |
| `docs/testing.md` | Optional. `## Must not regress`: a terse list of invariants. `## Manual checks`: checks to run by hand. `## Implementation constraints`: constraints that pass the [code comments](#code-comments) test. `## Recheck on a Pi upgrade`: reliance on private Pi behaviour that no fingerprint, test, or type check covers. |

Do not write glossaries, internals or design documents, Pi compatibility diaries, or Markdown next to source files. A link into another package goes only to its `README.md`.

An extension README shows every user setting in one `jsonc` block, with each comment on a line of its own, and says that readers must remove the comments, because Pi reads `settings.json` as plain JSON. `vpr docs:check` parses these blocks.

## Pi documentation links

Agent docs (`AGENTS.md` and `docs/agents/`) may link the installed Pi documentation under `node_modules`, which matches the workspace's Pi version. Docs for people link the published pages at `https://pi.dev/docs/latest/<page>`, because `node_modules` doesn't exist on GitHub or before setup.

## Code comments

Source files hold no comments except directives that a tool reads, such as lint suppressions and TypeScript pragmas; the [`workspace/no-comments` lint rule](../.scripts/no-comments-rule.ts) enforces this. Give a directive its reason after `--` where the tool supports it.

A constraint that the code cannot carry goes under `## Implementation constraints` in the owning package's `docs/testing.md`, in the package's `AGENTS.md` instead when an agent must know it before it edits anything in the package, or in [workspace development](development.md) for workspace tooling, only when undoing it unknowingly is costly (data loss, a security or privacy exposure, a hang or leak, a race, breakage on a Pi upgrade or another platform, a broken contract between packages or with a persisted format, or a crossed architectural boundary) and neither the code, its names and types, its tests, nor existing docs reveal it. State the constraint as current behaviour, with only the reason needed to keep it. Always record the source, URL, licence, and copyright line of copied code.
