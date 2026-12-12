# Utility test coverage for maintainers

[Package](../README.md)

## Must not regress

- **Critical, unit:** Lexical path containment does not treat sibling prefixes as descendants.
- **Critical, integration:** POSIX-shell argument quoting keeps empty strings, whitespace, Unicode, apostrophes, and shell metacharacters as literal arguments in a real Bash process, when callers supply NUL-free text.
