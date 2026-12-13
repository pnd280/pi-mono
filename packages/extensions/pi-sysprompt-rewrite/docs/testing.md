# Sysprompt-rewrite test coverage for maintainers

[Package](../README.md)

## Must not regress

- **Critical, e2e:** Rules in project settings never change the provider request, even in trusted projects.
- **Critical, e2e:** Trusted project settings can turn the docs collapse off; untrusted project settings cannot.
- **High, e2e:** Global rules rewrite the bodies of the sections that they list, in list order, in the provider request, including section patches added during the session. The saved session keeps the original text.
- **High, e2e:** With the docs collapse off, the [README example](../README.md#configuration) changes exactly the two lines of Pi's `docs` section, as the README diff shows, and nothing else in the request.
- **High, e2e:** With the docs collapse on, the request's `docs` section is the pointer line with the PI_* hint, `rules` lacks the PI_* bullet, and the file holds the rewritten `docs` body. After bash is deactivated, the pointer omits the hint. The saved session keeps Pi's sections.
- **High, e2e:** When the docs file can't be written, such as with a directory at its path, one warning appears and every request keeps Pi's `docs` section.

## Manual checks

Load the extension in an offline Pi SDK session with a faux provider, `piDocsCollapse` enabled in the global settings, `TMPDIR` set to a disposable directory, and a trusted project.

| Do                                                                                                            | Expect                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Set `piDocsCollapse.fileName` to `../x.md`, then to `sub/x.md`, in the trusted project's `.pi/settings.json`. | One warning names the project settings file but not the value, no file appears outside `TMPDIR` or in a subdirectory, and `TMPDIR/pi-docs.md` holds the docs. |

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour, which fails silently when it changes.

- The PowerShell tool's guideline is exactly the bash guideline's PI_* line, on a line of its own in `rules` (`src/docs-collapse.ts`).
- Pi sets `systemPromptOptions.forceSystemPrompt` on the object passed to every `before_agent_start` handler when one returns `systemPrompt`; otherwise the docs collapse writes a file that no request points to.
