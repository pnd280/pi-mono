# Tool-display test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage) · [Glossary](../GLOSSARY.md)

This package tests settings trust, delegated execution through its private Pi host access, native tool subscriptions, file mutation capture, patch parsing, bounded patch generation, [saved call facts](../GLOSSARY.md#interpretation), and hook ownership across reload and disposal. Libs and utils own shared budgets and algorithms, and producers own their result contracts, such as [`pi-read/result`](../../pi-read/docs/result.md).

## Must not regress

### Settings and selection

- **Critical, e2e:** Untrusted project settings are excluded before validation, so an invalid untrusted section cannot disable display.
- **High, unit:** An invalid global or trusted project section keeps original tool renderers and disables [native observation](../GLOSSARY.md#interpretation), even if a later section overrides its values.
- **High, unit:** Renderer overrides match exact tool names, including prototype-like names, before automatic adapter selection.
- **High, e2e:** Under automatic selection, tools without a verified adapter keep a supplied renderer slot, from their definition or a `registerToolRenderer` resolver, and receive generic cards only when neither slot exists.
- **High, e2e:** Under automatic selection, unregistered tools always receive generic cards, so late registration can upgrade them.
- **High, unit:** Package provenance requires the named package as the npm source or entry point, not a lookalike name or an SDK label.

### Execution

- **Critical, e2e:** Failures in observation callbacks or session entry writes do not replace a delegated tool result or error. A failed entry write shows a warning.
- **Critical, unit:** Borrowed arguments, results, and messages stay unchanged during argument validation, rendering, expansion, and row reuse.
- **Critical, e2e:** Source terminal controls in a skill listing's directory, skill names, skill descriptions, or fallback text never reach its rendered row.
- **Critical, e2e:** Observed native calls keep their construction settings, including the shell path and command prefix.
- **Critical, e2e:** Collection in TUI, RPC, print, and JSON preserves execution, trusted settings, verified native selection, renderer overrides, and middleware.
- **Critical, e2e:** Native observation runs only for calls with verified native provenance and the specialised native adapter selected.
- **High, e2e:** Display integration preserves tool parameter schemas and results produced through Pi's middleware.
- **High, e2e:** Display integration registers no tools and leaves the active tool selection unchanged.
- **High, e2e:** Startup and the session remain usable when private host hooks are incompatible or non-writable.
- **High, e2e:** Highlighted `edit` diff rows in Pi's regular terminal mode fit within the terminal width, so an over-wide diff row cannot stop the session.
- **High, e2e:** Failed hook installation leaves no partial hooks, including on one row whose later hook fails after its first hook was installed.
- **High, e2e:** Live and replayed read cards, collapsed and expanded, warn when the model received a placeholder instead of the read image.
- **High, e2e:** Buffered and replayed tool rows retain the correct call's arguments and results. When message-end middleware renames a call, its card, observation, and saved facts follow the final tool.
- **High, integration:** Mutation observations preserve native write outcomes and queue order.
- **High, integration:** Mutation observations distinguish unavailable source from complete UTF-8 source.
- **High, integration:** Mutation observations add no post-write reads, and display uses their shared capture rather than rereading targets.
- **High, integration:** Bounded patch requests refuse oversized inputs and results.
- **High, integration:** Bounded patch requests recover after worker failure without blocking later requests or retaining unbounded queued source.
- **High, unit:** Patch parsing accepts only one unified patch within the caller's byte bound, and rejects invalid hunk counts and unordered or overlapping ranges in either source version.

### Saved facts

- **Critical, unit:** `pi-tool-display.call` entries contain only the listed operation, outcome, exit, timeout, application, change, and nested change facts and bounded patches.
- **Critical, unit:** Call records above the whole-record byte limit are rejected, including when unknown fields cause the excess.
- **High, unit:** An `edit` change fact is saved when the result cannot replace it: a non-successful result, or a missing, invalid or different `details.patch`.
- **High, unit:** A `write` creation entry without a patch replays the same diff as the observed patch. When they differ, the entry keeps the observed patch.
- **High, e2e:** Call facts use custom session entries, not model-context messages.

### Replay

- **Critical, e2e:** Replay restores matching saved facts without rerunning tools or observing source mutations again. Eligible expanded cards may still read saved output.
- **High, e2e:** After a fork and reload, replay shows session facts and Pi's durations for the same calls.
- **High, e2e:** Replay of a codemode script's nested `edit` and `write` calls shows the same changed files and line counts as live.

### Hooks and disposal

- **High, e2e:** Reload and removal restore only hooks and definitions still owned by this extension, and keep wrappers installed later.
- **High, integration:** Retained observation callbacks cannot update calls or persist facts after their display session is disposed.
- **High, e2e:** Disposing a native-tool subscription stops that subscription's observation callbacks without disabling surviving subscriptions.
- **High, e2e:** Disposing a file-mutation subscription stops that subscription's observation callbacks without disabling surviving subscriptions.
- **High, e2e:** Disposal leaves other mutation subscribers and later wrappers active.
- **High, e2e:** Disposed collectors cannot update or persist into replacement sessions.
- **High, e2e:** Pending host-event continuations cannot reattach assistant decoration after disposal or take row ownership from a replacement transcript binding.
- **High, e2e:** When one row's cleanup fails, disposal still restores the other rows and the host hooks, and warns instead of throwing.

## Not tested

- The full presentation matrix is below the severity bar. It includes [call interpretation](../GLOSSARY.md#interpretation), adapter recognition and fallback, [exploration groups and runs](../GLOSSARY.md#transcript-structure), cards, labels, pending markers, diffs and previews, saved-output reads (budgets and file-state checks), preview caching, nested-instruction notice and skill listing cards, context status rows, and profile change rows. Use the [manual checks](#manual-checks) for them. Safety tests make limited assertions about recognition, interpretation, and rendered text.
- Missing-newline markers, and the line text, coordinates, and counts of a successful patch parse, have no parser test of their own. The [saved facts](#saved-facts) tests cover the comparison of parsed hunks.
- Live MCP requests are not tested because they need paid or live services.
- Pi and the producing extensions own upstream tool execution matrices.
- Pi owns native persistence internals.
- A FIFO source that could block a native write, and a diff worker that misses the parent deadline, are not tested because no observed failure has made either reach a broken session.
- The [release check](../../../../docs/development.md#release-branch) owns worker loading in the installed `release` tree, where workers get no Pi host packages.

## Manual checks

The [API](../src/host/install.test.ts) and [installed-CLI](../src/host/install-cli.test.ts) fixtures test host integration. Headless render assertions do not establish terminal behaviour, so use the [terminal checks](validation.md) for terminal image protocols, drag selection, visual themes, platform-specific shell behaviour, and the full visual scenario matrix.
