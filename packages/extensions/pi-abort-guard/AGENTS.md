# [pi-abort-guard](README.md) development

## Constraints

- Wrap the editor that Pi or an earlier extension set, and change only its `handleInput` and `embedWorkingStatus`, so that other extensions' changes to the same editor stay in either load order.
- Turning off `embedWorkingStatus` on the built editor works only because Pi reads it from the instance after the factory returns; no test covers it.
- The hint imports `keyText()` outside a renderer; it names the configured keys only because Pi's extension loader maps that import to Pi's own copy.
