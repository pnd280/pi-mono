# @pi-mono/utils

Pure helpers for workspace extensions and libraries: no file access, no shared state. Helpers with side effects belong in [libs](../libs/README.md).

- [`errors`](src/errors.ts): error codes and messages of caught values that need not be `Error` objects.
- [`model-reference`](src/model-reference.ts): validate a `provider/model-id` setting and look it up in a model registry.
- [`output-text`](src/output-text.ts): tool output with generated omission notices tracked as UTF-16 ranges.
- [`paths`](src/paths.ts): lexical path containment, display, home expansion, and Windows drive aliases, without symlink resolution.
- [`shell`](src/shell.ts): quote NUL-free text as one literal POSIX-shell argument; not for `cmd.exe` or PowerShell.
- [`task-envelope`](src/task-envelope.ts): format and parse the model-facing frames of subagent task and job results. Pass the parsers the expected ID, state, and outcome from validated result details, never from the text.
- [`thinking-levels`](src/thinking-levels.ts): Pi's model thinking levels, in Pi's order.
- [`utf8`](src/utf8.ts): decode and clip byte windows at code-point boundaries.
- [`xml`](src/xml.ts): escape text for XML attributes and content.

[Test coverage](docs/testing.md) lists the invariants.
