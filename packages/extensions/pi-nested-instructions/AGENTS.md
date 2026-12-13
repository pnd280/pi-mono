# [pi-nested-instructions](README.md) development

- Discover once per tool batch at `turn_end`, from tool inputs only. Never replace tools, steer, or read tool results.
- Never change the system prompt text: not every provider accepts a system prompt that changes mid-conversation. Pi has no API to register a skill mid-session, so register every nested skill folder once through `resources_discover`, remove them from each run's prompt in `before_agent_start` (except skills Pi loaded itself), and announce them in skill listings.
- Build listings only with Pi's `loadSkillsFromDir` and the `indirect` format of `formatSkillsForPrompt`, so parsing and the list format stay Pi's.
- Keep the instruction filename order in `storage.ts` and the skip rules of the skill search (dot directories, `node_modules`, the three ignore files) equal to Pi's native loaders; nothing checks them against Pi.
- Commit refresh messages at lifecycle rank `100`, below pi-profiles' `200`, so they precede its startup entries.
- A notice or listing counts only while the projected session still holds a message with its `messageDigest`; never trust metadata alone.
