# Utility test coverage for maintainers

[Package](../README.md)

## Must not regress

- **Critical, unit:** Lexical path containment does not treat sibling prefixes as descendants.
- **Critical, integration:** POSIX-shell argument quoting keeps empty strings, whitespace, Unicode, apostrophes, and shell metacharacters as literal arguments in a real Bash process, when callers supply NUL-free text.

## Recheck on a Pi upgrade

No fingerprint or test covers this reliance on private Pi behaviour.

- `src/thinking-levels.ts` is a copy of `MODEL_THINKING_LEVELS` from `@earendil-works/pi-ai/providers/model-schema`, in the same order: Pi's documented extension imports exclude that subpath, and Pi's unbundled extension loader fails to resolve it.
- `isVirtualModel` in `src/model-reference.ts` equals Pi's unexported `isVirtualModel` in `@earendil-works/pi-coding-agent/dist/core/virtual-models.js`. pi-agent-summary applies it to assistant messages to leave failed routing out of a summary's models, which relies on Pi leaving the virtual model on a message whose routing failed.
