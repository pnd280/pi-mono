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

- Text: [output notices](src/output-text.ts), [UTF-8 windows](src/utf8.ts), prompt [skill references](src/skill-reference.ts), and subagent [task envelopes](src/task-envelope.ts).
- Paths and commands: [lexical paths](src/paths.ts), [POSIX-shell argument quoting](src/shell.ts).
- Settings and errors: [`provider/model-id` references](src/model-reference.ts), [thinking levels](src/thinking-levels.ts), and [error codes and messages](src/errors.ts) of caught values that need not be `Error` objects.

## Docs

- [Caller boundaries](docs/caller-boundaries.md): inputs, failure results, and caller duties for each helper.
- [Terminal text](../libs/src/tui/terminal-text/index.ts) and [keybindings](../libs/src/tui/keybindings/index.ts) in libs: terminal-text sanitisation and shortcut normalisation.
- [Pi compatibility for maintainers](docs/pi-compatibility.md): host assumptions to check when upgrading Pi.
