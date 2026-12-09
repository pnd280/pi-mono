# Pi-update test coverage

[Pi-update skill](../SKILL.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This skill tests the fingerprint probe's argument and environment builder; package tests own extension behaviour.

## Must not regress

- **Critical, unit:** The fingerprint probe is configured to load only the explicit extension and to run from an isolated home with an allow-listed environment.

## Not tested

- Failure of the fingerprint scan on unreadable source files is below the severity bar.
- The unit test does not start Pi. The [fingerprint check](compatibility-checks.md#host-fingerprints) loads the installed CLI with `--help` to inspect its method sources.
