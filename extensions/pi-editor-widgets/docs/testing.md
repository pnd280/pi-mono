# Editor-widget test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests settings writes from the layout menu and editor focus, while libs owns settings trust and writes, the shared settings frame, and the [interactive host fixture](../../../libs/src/validation/interactive-host/index.ts).

## Must not regress

- **Critical, e2e:** Only an explicit **Ctrl+S** save in `/widgets` writes layout settings, so opening the menu, previewing edits, closing a dirty draft, and clicking the context widget leave the global and trusted-project settings files byte-for-byte unchanged.
- **High, e2e:** Closing a dirty `/widgets` draft restores the effective saved layout.
- **High, e2e:** When the editor has focus, clicking the context widget in fullscreen mode keeps subsequent typing in the editor.

## Not tested

- Layout scope replacement and invalid-layout fallback, failed-save retries, coordinator ownership of native widgets and the footer through reloads and shutdown, stale-menu saves, host cancellation, and nested-edit retargeting after registration changes are below the severity bar, because they affect layout only; check them manually.
- Token-widget formatting, general row wrapping and padding, image rendering, region clipping, menu hints, save-feedback timing, and copy visibility after removal are below the severity bar. The [manual checks](#manual-checks) cover them and mouse behaviour beyond the focus and settings-write scenarios.
- The [git changes](settings.md#git-changes) item has no automated tests: its counts and markers are below the severity bar, and no listed invariant covers when Git runs and stops. The [manual checks](validation.md#git-changes) cover both.
- The libs [settings-file](../../../libs/src/settings-file/index.ts) tests own project trust, preservation of unrelated settings, and refusal to overwrite malformed, oversized, or locked settings files.
- Inactivity outside the TUI is not tested: in print, JSON, and RPC modes the extension should set no status, widget, or footer, patch no host, write no settings, and make `/widgets` report that it needs the interactive TUI. The [manual checks](validation.md#outside-the-tui) cover it.
- The interactive session picker and physical-terminal behaviour are not tested because the host fixture does not drive them.

## Manual checks

Use the maintainer [terminal validation guide](validation.md).
