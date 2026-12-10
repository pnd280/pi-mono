# Nested-instruction message adapter contract

[Nested-instruction message adapter](README.md) · [Adapter development](../../../docs/adapters.md)

## Arguments and results

The producer owns the persisted schemas and the model-facing preambles. Summary counts come only from validated notice and listing details. When a listing's details are valid, its card shows the skill names and descriptions from them, never the model-facing skill list. With invalid details, expansion shows the sanitised message text.

## Display

The [card renderers](../../rendering/notice.ts) live with the shared card layout. Body formatting waits until expansion. The adapter performs no discovery and none of the [prohibited adapter actions](../../../docs/adapters.md#prohibited-actions).
