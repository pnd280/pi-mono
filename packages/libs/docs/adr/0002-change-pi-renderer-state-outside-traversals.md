# Change Pi's renderer state only outside its traversals

[@pi-mono/libs](../../README.md) · [Responsive custom UI](../../src/tui/responsive-custom-ui/README.md) · [Fullscreen input host compatibility](../tui-fullscreen-input.md)

Responsive custom views remount between inline and overlay presentations. The layout check that detects a presentation switch runs during Pi's render traversal, so it only requests the remount, and the remount runs after the traversal. Fullscreen input routing also fingerprints a renderer method that it reaches through Pi's TUI proxy.

## Problem

Pi renders its component tree by traversing it, and mutating the tree during that traversal makes Pi traverse a changed tree. Pi's TUI proxy wraps renderer methods in forwarding closures, so the source of a method read through the proxy does not match the renderer method's fingerprint.

## Decision

### Responsive remounts

- When `checkLayout` detects a presentation switch, it defers `finish` with `queueMicrotask(finish)` because `checkLayout` runs inside `render` and Pi's component tree must never be mutated during Pi's render traversal.

### Fullscreen input routing

- `capability` reads `getVisibleOverlayFocusRestore` from `Reflect.getPrototypeOf(tui)` rather than from the proxy itself to fingerprint its source with `inspectedSource` and then invokes that function on `tui`, because Pi's TUI proxy wraps methods in forwarding closures whose source would not match the renderer method fingerprint.
