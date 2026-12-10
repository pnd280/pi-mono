# Tool-display test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage) · [Glossary](../GLOSSARY.md)

This package tests the safety of its settings, execution, [saved call facts](../GLOSSARY.md#interpretation), replay, and hooks. Libs and utils own shared budgets and algorithms, and producers own their result contracts, such as [`pi-read/result`](../../pi-read/docs/result.md).

## Must not regress

### Settings

- **Critical, e2e:** Untrusted project settings are excluded before validation, so an invalid untrusted section cannot disable display.
- **High, e2e:** An invalid global or trusted project section keeps original tool renderers and disables [native observation](../GLOSSARY.md#interpretation), even if a later section overrides its values. Prototype-like renderer override names are exact keys whose values are validated.

### Execution

- **Critical, e2e:** Failures in observation callbacks or session entry writes do not replace a delegated tool result or error. A failed entry write shows a warning.
- **Critical, e2e:** Borrowed arguments, results, and messages stay unchanged during argument validation, rendering, and redraw by the shared host renderer.
- **Critical, e2e:** Source terminal controls in a skill listing's directory, skill names, skill descriptions, or fallback text never reach its rendered row.
- **Critical, e2e:** Observed native calls keep their construction settings, including the shell path and command prefix.
- **Critical, e2e:** Collection in print mode preserves execution, trusted settings, renderer overrides, and middleware results. A `generic` override of a native tool stops its observation.
- **Critical, e2e:** Native observation runs only for calls with verified native provenance, so an SDK lookalike with a `builtin` source label keeps its own execution, mutates no native target, and saves no facts.
- **High, e2e:** Display integration sends the model unchanged tool names and parameter schemas, and registers no tools.
- **High, e2e:** Startup and the session remain usable when private host hooks are missing or non-writable.
- **High, e2e:** Highlighted `edit` diff rows in Pi's regular terminal mode fit within the terminal width, so an over-wide diff row cannot stop the session.
- **High, e2e:** Failed hook installation leaves no partial hooks, including on one row whose later hook fails after its first hook was installed.
- **High, e2e:** When message-end middleware renames a call, its live and replayed card, observation, and saved facts follow the final tool.
- **High, integration:** Concurrent mutation observations attribute each change to its own call from the native patch, without rereading the target.
- **High, integration:** A mutation aborted before commit writes nothing, and a committed write is reported even if a later abort hides the result.
- **High, integration:** Mutation observations return source only when it is complete UTF-8 that did not change during capture.
- **High, integration:** Bounded patch requests refuse oversized sources before diffing and oversized generated patches.
- **High, unit:** Patch parsing accepts only one unified patch within the caller's byte bound, and rejects invalid hunk counts and overlapping ranges in either source version.

### Saved facts

- **Critical, unit:** `pi-tool-display.call` entries keep only the listed operation, outcome, exit, timeout, application, change, and nested change facts, and reject patches above the patch limit.
- **Critical, unit:** Call records above the whole-record byte limit are rejected when read, including when unknown fields cause the excess, and the live writer refuses them before appending, keeping the live facts.
- **High, unit:** A `write` applied although Pi published a failure is saved and replayed as applied, with its observed patch rather than one rebuilt from its content.
- **High, e2e:** Call facts use custom session entries, not model-context messages.

### Replay

- **Critical, e2e:** After a fork, a saved fact added on another branch, and a reload of the selected leaf, replay restores only the matching saved facts of the selected branch, entry, and call, and renders the expanded rows without rerunning tools or rereading mutation targets. [Saved-output previews](recording.md#replay) are the documented exception and are not tested here.

### Hooks and disposal

- **Critical, e2e:** A replacement session gets a new collector. While its call with a reused ID is pending, a late completion delivered to the replaced collector's listener and a retained observation callback each leave both the disposed call and the replacement unchanged, and the replacement's row and saved facts come only from itself.
- **High, e2e:** Reload and removal restore only hooks and definitions still owned by this extension, and keep host lookups, native `execute` wrappers, and mutation subscribers installed later.
- **High, e2e:** When one row's cleanup fails, disposal still restores the other rows and the host hooks, and warns instead of throwing.

## Not tested

- The full presentation matrix is below the severity bar. It includes [call interpretation](../GLOSSARY.md#interpretation), adapter recognition, selection and fallback, renderer override precedence, package provenance, [exploration groups and runs](../GLOSSARY.md#transcript-structure), cards, labels, pending markers, diffs and previews, assistant prose decoration, saved-output reads (budgets and file-state checks), preview caching, nested-instruction notice and skill listing cards, context status rows, profile change rows, and replayed nested codemode changes. Use the [manual checks](#manual-checks) for them. Safety tests make limited assertions about recognition, interpretation, and rendered text.
- Adapter-specific rendering of borrowed data is below the severity bar; the shared host renderer check covers the common path.
- Buffered rows during thinking updates, image placeholder warnings for text-only models, and Pi's durations on replayed cards have no automated test; use the [terminal checks](validation.md).
- Which `edit` and `write` creation facts are omitted because the published result or content reproduces them is not tested; omitting too much only loses a diff that the manual checks show.
- Missing-newline markers, and the line text, coordinates, and counts of a successful patch parse, have no parser test of their own. The [saved facts](#saved-facts) tests cover the comparison of parsed hunks.
- Recovery of bounded patch requests after a worker failure is not tested, because forcing heap exhaustion is slow and nondeterministic under a loaded suite.
- Subscription internals, such as disposal during dispatch and wrapper sharing across default-tool reloads, and repeated installation and disposal cycles, are not tested separately. The removal test covers surviving wrappers and subscribers.
- Rarer private-hook changes, such as a replaced `handleMouse` or `toggleToolOutputExpansion`, are not tested; the missing and non-writable hook tests cover the fallback path.
- Live MCP requests are not tested because they need paid or live services.
- Pi and the producing extensions own upstream tool execution matrices, and Pi owns native persistence internals.
- A FIFO source that could block a native write, and a diff worker that misses the parent deadline, are not tested because no observed failure has made either reach a broken session.
- Diff-worker loading in the installed `release` tree, where workers get no Pi host packages, is below the severity bar: a failed worker only replaces the diff with a notice. The [release check](../../../../docs/release-testing.md) covers extension loading.

## Manual checks

The [API fixture](../src/host/install.test.ts) tests host integration through an SDK session. Headless render assertions do not establish terminal behaviour, so use the [terminal checks](validation.md) for the installed CLI, terminal image protocols, drag selection, visual themes, platform-specific shell behaviour, and the full visual scenario matrix.
