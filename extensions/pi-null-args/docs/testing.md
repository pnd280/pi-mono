# Null-argument test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package has no automated tests; Pi owns argument validation and the removal of real `null` values.

## Must not regress

This package has no invariants: cleaning `"null"` argument text is a convenience shim below the severity bar.
