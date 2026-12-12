# Change Pi's renderer state only outside its traversals

[@pi-mono/libs](../../README.md) · [Responsive custom UI](../../src/tui/responsive-custom-ui/index.ts)

Responsive custom views remount between inline and overlay presentations.

## Problem

Pi renders its component tree by traversing it, so mutating the tree during that traversal makes Pi traverse a changed tree.

## Decision

`checkLayout` runs inside `render`, so when it detects a presentation switch it defers `finish` with `queueMicrotask` instead of remounting during the traversal.
