# Pi compatibility for maintainers

[@pi-mono/utils](../README.md)

> Last verified against Pi 1.9.0 with package checks, the offline boundary tests, and a source review of the Pi 1.8.0 to 1.9.0 changes. Not covered: platform-specific and live-provider checks.

## Checklist

- [ ] Pi tool results still carry text that the [output-text](../src/output-text.ts) consumers transform with omission ranges as UTF-16 offsets.
- [ ] Pi's byte-limited tool output still clips a head or tail edge that [`decodeUtf8Window`](../src/utf8.ts) identifies correctly.
- [ ] Pi still runs input handlers before its native skill insertion, which starts only at a leading `/skill:<name>` followed by a literal space or the end, and before prompt-template expansion, which ends the name at any whitespace, as the [skill-reference guard](../src/skill-reference.ts) assumes.
- [ ] [Thinking levels](../src/thinking-levels.ts) match `MODEL_THINKING_LEVELS` in Pi's `@earendil-works/pi-ai/providers/model-schema`, in the same order.

## Limitations

The current host offers these related helpers, and none replaces a module here:

- `MODEL_THINKING_LEVELS` in `@earendil-works/pi-ai/providers/model-schema`: in Pi 1.7.0 to 1.9.0, installed extensions can't import it. In Pi 1.8.0 and 1.9.0, Node can resolve this exported subpath, but Pi's extension loader rewrites it through the `@earendil-works/pi-ai` root alias and can't resolve the result. [Thinking levels](../src/thinking-levels.ts) keep a copy.
- `resolveCliModel` from the `@earendil-works/pi-coding-agent` root resolves CLI provider and model options against the model registry. [`model-reference`](../src/model-reference.ts) only checks the `provider/model-id` syntax and looks it up with the caller's `find(provider, id)`, with no CLI selection rules.
- `truncateHead`, `truncateTail`, and `truncateLine` from the `@earendil-works/pi-coding-agent` root truncate decoded strings. [`decodeUtf8Window`](../src/utf8.ts) decodes a raw byte window and counts the bytes that it drops at a clipped edge.
