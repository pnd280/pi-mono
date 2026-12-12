# [pi-nested-instructions](README.md) development

- Discover once per tool batch at `turn_end`, from tool inputs only. Never replace tools, steer, or read tool results.
- Never change the system prompt text; see [ADR 0001](docs/adr/0001-announce-nested-skills-in-messages.md).
- Keep the instruction filename order in `storage.ts` and the skip rules of the skill search (dot directories, `node_modules`, the three ignore files) equal to Pi's native loaders; nothing checks them against Pi.
- Commit refresh messages at lifecycle rank `100`, below pi-profiles' `200`, so they precede its startup entries.
- A notice or listing counts only while the projected session still holds a message with its `messageDigest`; never trust metadata alone.
