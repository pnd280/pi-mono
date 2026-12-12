# Agent-summary test coverage for maintainers

[Package](../README.md)

This package has no automated tests: summaries, timing, the live timer, and rendering are display-only.

## Manual checks

Launch `vp exec pi -e ./packages/extensions/pi-agent-summary -e ./packages/extensions/pi-todo -e ./packages/extensions/pi-tool-display` from the repository root, and run each check in regular and fullscreen modes.

| Do                                               | Expect                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Ask the agent to run a `bash` command            | The timer counts up live, and a summary appears when it settles.                                             |
| Watch the working message during a long response | `n/s` estimates the response while text streams. After the response, it shows the run rate.                  |
| Click a summary in fullscreen; press **Ctrl+O**  | Clicking toggles one summary; **Ctrl+O** toggles all of them. Expanded summaries show the local finish time. |
| Narrow the terminal                              | The summary wraps with a four-column indent.                                                                 |
| Emit one counter twice during a run              | The summary line shows its segment with count 2 after the command count, and shows again after resume.       |
| Abort a run, then resume the session             | The timer and rate are gone, and saved summaries show again.                                                 |
