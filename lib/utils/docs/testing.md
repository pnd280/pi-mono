# Utility test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../docs/agents/testing.md#coverage)

This package tests pure validation and transformation. [Libs](../../libs/docs/testing.md) owns scheduling, cancellation, filesystem access, and terminal rendering; consumers own discovery policy.

## Must not regress

- **Critical, unit:** Lexical path containment does not treat sibling prefixes as descendants.
- **Critical, integration:** POSIX-shell argument quoting keeps empty strings, whitespace, Unicode, apostrophes, and shell metacharacters as literal arguments in a real Bash process, when callers supply NUL-free text.

## Not tested

- Model-reference parsing, output omission classification, skill-reference expansion, task- and job-envelope parsing, and UTF-8 window decoding are below the severity bar.
- Libs or consumers own filesystem path resolution, Git inspection, wall-clock timers, and UI interactions.
- Zod owns its generic type machinery.
