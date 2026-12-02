# Preserve prompt data and keep it out of diagnostics

[pi-prompt-manager](../../README.md) · [Storage and recovery](../storage.md)

Stored collections hold the user's prompt text. This decision records how [`collection.ts`](../../src/storage/collection.ts), [`processing.ts`](../../src/storage/processing.ts), [`manager.ts`](../../src/manager.ts), [`model.ts`](../../src/model.ts), and [`clipboard.ts`](../../src/clipboard.ts) avoid changing that text or its documents, and avoid showing it in notifications.

## Problem

Zod drops own `__proto__` keys and skips them during validation, so a document rewritten from a parsed copy can lose data. Transferring a buffer to the collection worker can detach memory that other code still uses, or fail for a pooled buffer. Parse, host, and clipboard errors can contain prompt text, which must never reach a notification.

## Decision

### Stored documents and buffers

- Extending [document format](../storage.md#document-format), `finiteNumbers` walks every own property with `Object.values` rather than a Zod JSON schema because Zod skips own `__proto__` keys, and rewriting a parsed document writes every other value as the JavaScript value `JSON.parse` produced, so negative zero becomes `0` in addition to rounding numbers beyond double precision.
- Extending [runtime validation](../../../../../docs/agents/runtime-validation.md), `validDocument` uses only the `success` flag of `documentEnvelopeSchema.safeParse` and keeps the original parsed object, because Zod's parsed copies omit keys such as own `__proto__` that must stay intact in stored documents.
- `processRequest` copies `request.options.raw` with `Uint8Array.from` before transferring its `ArrayBuffer` to the worker, because transferring a `Buffer`'s own backing store would detach the caller's buffer, and Node refuses to transfer the shared pool that backs a pooled `Buffer`.

### Error messages

- `errorMessage` in [`model.ts`](../../src/model.ts) returns the message only for `PromptError` instances and replaces every other exception with a fixed generic text, because arbitrary JSON parse or host exceptions can include prompt source text.
- `NativeClipboardError` holds only fixed diagnostic texts that never include clipboard contents or helper output, so `PromptManager.copy` can show `NativeClipboardError` messages to the user and replace every other error with a generic message.
