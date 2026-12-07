# [pi-skills](README.md) development

## Constraints

- Register input behaviour only through the [input chain](../../libs/src/input-chain/index.ts), at transform rank `100`, between the [pi-t3-skills transforms](../pi-t3-skills/docs/rules.md#use-with-pi-skills).
- Compose the editor wrapper with an earlier extension's editor factory.
