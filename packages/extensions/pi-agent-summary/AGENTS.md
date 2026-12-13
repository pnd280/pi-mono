# [pi-agent-summary](README.md) development

## Constraints

- `src/index.ts` recognises failed virtual-model routing with `isVirtualModel` (`@pi-mono/utils/model-reference`), which no test or fingerprint covers; recheck it when Pi changes virtual models.
