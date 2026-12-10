# Release build test coverage for maintainers

[Release branch](development.md#release-branch) · [Testing policy](agents/testing.md#coverage)

The release check in [build-release.ts](../.scripts/build-release.ts) tests that an installed copy of the release tree loads in the Pi CLI; [release-check-provider.ts](../.scripts/release-check-provider.ts) supplies its offline model. Package tests own extension behaviour.

## Must not regress

- **High, e2e:** In a copy of the release tree installed with Pi's npm command, the Pi CLI loads every extension and completes an offline print-mode turn.

## Not tested

- Worker threads in the installed tree are below the severity bar: when one fails to start, pi-tool-display shows a diff-unavailable notice and pi-prompt-manager reports its collections of 1 MiB or more as unavailable, without changing stored data.
