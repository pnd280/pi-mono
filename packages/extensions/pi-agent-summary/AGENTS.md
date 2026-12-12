# [pi-agent-summary](README.md) development

## Constraints

- `src/index.ts` recognises failed virtual-model routing by `api: "pi-virtual"`, Pi's unexported `VIRTUAL_MODEL_API`, which no test or fingerprint covers; recheck it when Pi changes virtual models.
