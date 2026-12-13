# Testing

[Workspace development](../development.md)

Every test is a maintenance cost. Write the minimum: each automated test protects one invariant whose regression has high or critical severity. Behaviour outside that scope gets no automated test, however easy it is to test.

## Coverage

A package's optional `docs/testing.md` lists, under `## Must not regress`, the invariants with their severity and layer, and under `## Manual checks`, the checks to run by hand. The invariant list is the complete scope of the package's tests; the file's other sections, `## Implementation constraints` and `## Recheck on a Pi upgrade`, add no tests. Outside the packages, [fingerprints.test.ts](../../.agents/skills/pi-update/scripts/fingerprints.test.ts) protects the isolation of the fingerprint probe, and the release check in [build-release.ts](../../.scripts/build-release.ts) protects that the installed release tree loads every extension in the Pi CLI.

When you change code:

1. Read the affected package's `docs/testing.md` and the tests for the invariants your change touches.
2. For a listed invariant, run its tests. For a regression fix, show the failure (red) with an existing test before the fix and the pass (green) after it. Add a case only when no retained test exposes the defect.
3. If the change creates a [high or critical](#severity) risk that no listed invariant covers, stop and propose the invariant to the user, with its severity and the plausible defect. Add the invariant and its test only after explicit approval. When a plan comes before the implementation, propose the invariants there.
4. When behaviour is removed or drops below the bar, remove its invariant and tests in the same change.

A bug fix alone does not warrant a new test. If the fixed behaviour is not listed, fix it without a test, or propose an invariant under step 3.

### Severity

Critical severity covers:

- loss or corruption of user or session data
- credentials or secrets sent or shown to the wrong destination
- bypass of a trust or security boundary, such as untrusted project settings, path escape, symlinks, or file ownership
- an irreversible or destructive action

High severity covers:

- a silent wrong result that the user or model is unlikely to notice, such as wrong model context, lost input, or wrong saved facts
- ignored cancellation or abort
- a broken Pi startup or session
- state or resources leaking across sessions

Layout, wording, colours, glyphs, UI ordering, cosmetic limits, and convenience behaviour are below the bar. Verify them with manual checks.

### Layers

Choose the layer in this order:

1. Use e2e when the invariant spans more than one lifecycle step or crosses a Pi boundary: events, tool execution, session save or reload, provider requests, or settings with trust. An e2e test drives a real Pi host (SDK session or installed CLI) with an offline faux provider through public inputs, and asserts what the user or model observes.
2. Use integration when the risk sits at a filesystem or process boundary and needs no host.
3. Use unit only for pure security or data-integrity functions whose edge cases e2e cannot reach cheaply, such as path containment, patch parsing, or private-file checks.

Write one test per invariant; use a parameterised table only when each row is a distinct failure mode. Before adding a case, name the defect that retained tests cannot catch. Prefer one e2e scenario that exercises several invariants of a feature over a unit test for each.

## Test quality

- Assert independently specified results, never expectations derived from the result or a copy of the implementation's algorithm.
- Assert observable contracts, so that an equivalent refactor passes.
- A passing reduced suite does not prove that removed coverage was redundant. Preserve distinct regression scenarios of listed invariants during cleanup.
- A new test must go red: break the behaviour that it guards, see the test fail, then restore the behaviour. Report the failure output.
- Test each invariant once, at the layer that owns it. Consumers test their own policy and the integration risks of their adapters, wrappers, or monkey-patches, not unchanged Pi behaviour or a shared library's algorithm.

## Filesystem fixtures

Create mutable filesystem fixtures with `mkdtemp` or `mkdtempSync` under `tmpdir()` from `node:os`, not workspace `.tmp/`. Remove them during teardown. Workspace fixtures can become Vite+ cache inputs and cause misses.

## Runner

Colocate unit and integration `*.test.ts` files with their behaviour. Extensions can keep e2e tests and their host fixtures in `validation/`. Import explicitly from `vite-plus/test` and use `vp test run` with missing-test failures visible.

The root [vite.config.ts](../../vite.config.ts) sets one hang guard for each test; tests rely on it and set no limit of their own. Vitest does not search parent directories for it, so run tests from the repository root. It also limits workers and concurrent tests per file, because each e2e test starts several Pi processes; even so, a test in the full suite can take several times as long as it does alone. Guard process runs and fixture waits with [`STEP_TIMEOUT_MS`](../../packages/libs/src/validation/pi-process/index.ts). Assert a time limit only when the limit is the behaviour under test.

For a single file, pass its path:

```sh
vp test run <package-dir>/src/behavior.test.ts
```
