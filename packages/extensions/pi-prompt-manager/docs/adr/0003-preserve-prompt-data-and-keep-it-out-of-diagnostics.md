# Preserve prompt data and keep it out of diagnostics

[pi-prompt-manager](../../README.md) · [Storage and recovery](../storage.md)

Stored collections hold the user's prompt text and documents that users may have edited by hand.

## Problem

Zod drops own `__proto__` keys from parsed copies, so a document rewritten from one loses data. Transferring a buffer to the collection worker can detach memory that other code still uses. Parse, host, and clipboard errors can contain prompt text.

## Decision

### Stored documents

- `validDocument` keeps the original parsed object and uses only the `success` flag of `safeParse`, and `finiteNumbers` walks own properties with `Object.values`, so no key is lost on rewrite.
- `retainHistory` estimates each entry's encoded size instead of re-encoding every candidate, which is quadratic. The estimate must equal `encode` exactly: one too low fails the final size check, but one too high silently drops history that would have fit.
- `processRequest` copies the raw bytes with `Uint8Array.from` before transferring them, because transferring a `Buffer`'s store detaches the caller's buffer and Node refuses to transfer the shared pool.

### Error messages

- `safeErrorMessage` shows the message only of a `PromptError`, and `PromptManager.copy` only of a `NativeClipboardError`, whose texts are fixed; every other error becomes a generic text, because it may contain prompt text.
