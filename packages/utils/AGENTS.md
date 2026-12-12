# [@pi-mono/utils](README.md) development

## Constraints

- Keep `src/thinking-levels.ts` a copy of `MODEL_THINKING_LEVELS` from `@earendil-works/pi-ai/providers/model-schema`, in the same order: Pi's documented extension imports exclude that subpath, and Pi's unbundled extension loader fails to resolve it.
- `parseTaskEnvelope` and `parseJobEnvelope` take the expected ID, state, and outcome from validated result details, never from the text.
