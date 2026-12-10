# @pi-mono/libs

Shared extension code with side effects: files, processes, Pi hooks, and the terminal. Pure helpers belong in [utils](../utils/README.md). The [manifest exports](package.json) list the entry points.

- [Pi compatibility](docs/pi-compatibility.md): host assumptions to recheck when upgrading Pi.
- [Validation compile caches](docs/pi-process.md): debug slow or inconsistent validation launches.
- [Keybinding overlap](docs/tui-keybindings.md): why `resolveKeybindings` skips a key or validation rejects one.
- [Terminal text styling](docs/tui-terminal-text.md): which SGR styling `styledOutput` retains.
- [Testing](docs/testing.md): maintainer test guide.
