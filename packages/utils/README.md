# @pi-mono/utils

Workspace extensions and libraries need common transformations for source text and paths without file access or shared state. For example, `containsPath` checks lexically whether an absolute path lies inside another:

```ts
import { containsPath } from "@pi-mono/utils/paths";

console.log(containsPath("/repo", "/repo/src/index.ts")); // true
console.log(containsPath("/repo", "/repo-other/file.ts")); // false
```

Callers supply inputs and policy: the helpers do not read files, resolve symlinks, or decide what to block.

## Usage

Choose the [exported module](package.json) for your task:

- File and display text: [output notices](src/output-text.ts), [UTF-8 windows](src/utf8.ts).
- Paths: [lexical paths](src/paths.ts).
- Shell commands: [POSIX-shell argument quoting](src/shell.ts).
- Prompt text: [skill references](src/skill-reference.ts) replace skill tokens with a formatted reference to the skill file, and validate the format setting.
- Thrown values: [error codes and messages](src/errors.ts) of caught values that need not be `Error` objects.
- Model settings: [`provider/model-id` references](src/model-reference.ts), [thinking levels](src/thinking-levels.ts).
- Subagent results: [task envelopes](src/task-envelope.ts) format task and job results and extract their bodies.

| When you…                                         | Read                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Call a helper                                     | Its [caller boundaries](docs/caller-boundaries.md): inputs, failure results, and the duties that stay with the caller     |
| Sanitise terminal text or normalise shortcut keys | [Terminal text](../libs/src/tui/terminal-text/README.md) and [keybindings](../libs/src/tui/keybindings/README.md) in libs |
| Upgrade Pi or check a host assumption             | [Pi compatibility for maintainers](docs/pi-compatibility.md)                                                              |
