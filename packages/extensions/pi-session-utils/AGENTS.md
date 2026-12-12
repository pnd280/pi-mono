# [pi-session-utils](README.md) development

- When any naming settings section is invalid, turn naming off. Never merge the remaining scopes: dropping an invalid override can select another title model and send conversation text to a provider the user did not choose.
- `--parent-session` patches `SessionManager.prototype.buildSessionContext` in `src/startup.ts`, relying on Pi calling it at startup before the JSON header; no fingerprint covers it, only `validation/process.test.ts`.
