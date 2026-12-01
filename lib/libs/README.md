# @pi-mono/libs

Extensions in this workspace share code for work that touches files, processes, Pi hooks, or the terminal. For example, `settings-file` lets an extension update one key in `settings.json` under Pi's lock without losing unrelated keys.

For pure helpers with no side effects, use [utils](../utils/README.md). The [manifest](package.json) lists the supported entry points, such as `@pi-mono/libs/settings-file` or `@pi-mono/libs/tui/open-browser`.

## Usage

| Library                                                            | Responsibility                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| [tool-schema](src/tool-schema/README.md)                           | Zod input projection into a limited Pi tool-schema profile                |
| [codemode-notice](src/codemode-notice/README.md)                   | A codemode notice in model-only tool descriptions while codemode is on    |
| [working-message](src/working-message/README.md)                   | Shared working-message contributions and saved ordering                   |
| [input-chain](src/input-chain/README.md)                           | Input observers and ranked transforms from one `input` handler            |
| [prompt-parts](src/prompt-parts/README.md)                         | Ranked system-prompt parts appended once per run                          |
| [lifecycle](src/lifecycle/README.md)                               | Startup barrier, shortcut claims, shutdown phase, and run marks           |
| [settings-file](src/settings-file/README.md)                       | Bounded reads, trusted scopes, and locked settings-section saves          |
| [skill-reference-settings](src/skill-reference-settings/README.md) | Trusted loading of a skill-reference format setting                       |
| [file-rename](src/file-rename/README.md)                           | File replacement by rename, with bounded retries on Windows               |
| [tui](src/tui/README.md)                                           | Components, browser interaction, layout, terminal text, and host mounting |
| [timed-confirmation](src/timed-confirmation/README.md)             | Target comparison and confirmation deadline                               |
| [owned-hooks](src/owned-hooks/README.md)                           | Property replacement and conditional restoration                          |
| [lazy-import](src/lazy-import/README.md)                           | One shared import on first use                                            |
| [worker-queue](src/worker-queue/README.md)                         | Serial jobs on one lazy worker thread with idle retirement                |
| [output-buffer](src/output-buffer/README.md)                       | UTF-8 decoding and bounded stream retention                               |

The input-chain, prompt-parts, lifecycle, and working-message coordinators use a shared [coordinator protocol](src/coordination/README.md). Matching versions order their shared work independently of participant load order. Other extensions still run in Pi's load order; see the coordinator protocol for placement and version mismatches.

### Offline validation

| Library                                                                    | Responsibility                                                                          |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [validation/interactive-host](src/validation/interactive-host/README.md)   | Installed interactive host for isolated in-process tests                                |
| [validation/pi-process](src/validation/pi-process/README.md)               | Private workspace directories, isolated launch configuration, and shared compile caches |
| [validation/sdk-session](src/validation/sdk-session/README.md)             | Offline SDK sessions with isolated workspaces and teardown                              |
| [validation/provider](src/validation/provider/README.md)                   | Scripted assistant messages and event streams                                           |
| [validation/terminal-launcher](src/validation/terminal-launcher/README.md) | Interactive fixture launches and exit status                                            |
| [validation/tool-context](src/validation/tool-context/README.md)           | Complete native tool contexts for isolated unit fixtures                                |

## Configuration

Callers pass options per call. The [working-message coordinator](src/working-message/README.md#persistence) stores ordering in Pi's global and project settings.

## Side effects

Each library has its own effects; none makes network requests.

- Storage libraries read and write local files.
- TUI libraries and hooks modify Pi's host state.

## Validation

| When you…                             | Read                                                         |
| ------------------------------------- | ------------------------------------------------------------ |
| Upgrade Pi or check a host assumption | [Pi compatibility for maintainers](docs/pi-compatibility.md) |
