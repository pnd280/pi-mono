# pi-subagents test fixtures

[Package](../README.md) · [Test coverage](../docs/testing.md) · [Testing policy](../../../../docs/agents/testing.md)

This guide is for maintainers who write or change the e2e tests in this directory. The process scenarios run offline Pi [supervisors](../GLOSSARY.md#tasks-and-processes) in disposable workspaces and answer prompts with scripted models. The [terminal-text test](terminal-text.test.ts) binds the supervisor in the Pi SDK so it can render cards, dialogs, and the panel.

## Files

| File                                                               | Use                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [workspace.ts](workspace.ts)                                       | `createFixtureWorkspace` creates a workspace with `work/`, the Pi working directory, and `agent/`, which holds the settings. Its `extensions` option adds extensions that load after pi-subagents and the provider, and `earlierExtensions` adds extensions that load before them. `createFixtureDirectory` creates another working directory beside `work/`, for the `cwd` option of `Supervisor.start`. |
| [fixture.ts](fixture.ts)                                           | `withFixture` starts one or more supervisors in one workspace, stops each of them, and fails when a fixture process remains. `release` creates the `run-release` barrier file in `work/`.                                                                                                                                                                                                                 |
| [supervisor.ts](supervisor.ts)                                     | `Supervisor` drives one supervisor over RPC: `prompt`, `reply`, `command`, `entries`, `results`, `jobResults`, and `wait`.                                                                                                                                                                                                                                                                                |
| [provider.ts](provider.ts)                                         | The scripted model. The prompt text names the scenario. `supervisorPlan` gives the supervisor's tool calls, and `createStream` gives the replies. It also registers `/fixture-tree` and the `--fixture-launch` flag, which a test gives as a launch argument.                                                                                                                                             |
| [processes.ts](processes.ts)                                       | Lists and stops the processes whose working directory is in a fixture workspace. It reads Linux `/proc`.                                                                                                                                                                                                                                                                                                  |
| [foreign-bash.ts](foreign-bash.ts), [deny-tools.ts](deny-tools.ts) | Extensions for the `extensions` and `earlierExtensions` options: another owner of `bash` and an earlier extension that turns the four tools off at session start. Use [late-bash.ts](late-bash.ts) to register `bash` at session start after pi-subagents opens its binding. Start a new one from a copy of these.                                                                                        |
| [launch-terminal.ts](launch-terminal.ts)                           | The terminal launcher for the [manual checks](../docs/validation.md).                                                                                                                                                                                                                                                                                                                                     |

## Rules

- Read the process depth from `processDepth` in [depth.ts](../src/child/depth.ts). pi-subagents removes the depth environment variable when it loads.
- Hold a child with a loop that polls a barrier file in `work/`, as the provider's `runRelease` does. A child that waits on a promise that never settles during its session start can exit with code 0.
- The provider counts only background results after the current scenario prompt.
- Hold a window with a barrier file, never with a sleep ([ADR 0004](../docs/adr/0004-no-child-transport-seam.md)).

## Decisions

- [Isolate e2e fixtures from real projects and host state](../docs/adr/0012-isolate-e2e-fixtures-from-real-projects-and-host-state.md): read before you change the workspace marker, a provider scenario, environment isolation, or the leak check.
