---
name: pi-update
description: Audit or migrate workspace compatibility with a target Pi release.
disable-model-invocation: true
---

# Update Pi compatibility

Accept a target version; when none is supplied, use the latest stable release and ask only if it is a pre-release or the request names another release line. Audit and planning requests are read-only; migration requests authorise routine compatible substitutions, subject to the decision boundaries below. Do not commit, stage, reset, or discard changes.

## Workflow

Follow the six stages in order. Audit and planning requests skip stages 4 and 5: they go from stage 3 to the handoff without applying changes.

### 1. Establish the baseline

1. Inspect staged, unstaged, and untracked work. Treat changes for the same target as an in-progress migration to verify and continue, reported separately in the handoff; preserve all other changes.
2. Record target, declared workspace, and consumer-resolved versions. Run executable, terminal, and API checks against workspace-resolved Pi (`node_modules/.bin/pi`); a global CLI is not target evidence. Global Pi updates require an explicit request.
3. Read every intervening changelog section and linked migration note. Fetch the current and target releases with the [release fetch](references/compatibility-checks.md#fetch-a-release); only `pi-coding-agent` ships `docs/`, and packages such as `pi-ai` and `pi-tui` ship no `CHANGELOG.md`, so read those changelogs from the GitHub tag with `gh`. Give subagents the fetched paths, and keep `.tmp/pi-releases/` until the session ends.
4. Read relevant [Pi documentation](../../../docs/agents/pi-docs.md) fully and inspect examples, then declarations, exports, and implementation for unsettled contracts.
5. Inventory Pi contracts across imports, events, provider streams, helpers, private hooks, manifests, settings, and tests, following [shared consumers](../../../docs/agents/architecture.md#reuse-decision). Start from the private methods that [fingerprints.ts](scripts/fingerprints.ts) hashes and the private Pi behaviour listed under `## Recheck on a Pi upgrade` in each package's `docs/testing.md`, including shared packages; nothing else checks the latter. Report contracts that neither covers and that code and tests do not verify.
6. Run baseline checks for affected areas to distinguish existing failures from regressions. Record versions, release evidence, package coverage, shared consumers, and baseline results, and identify missing evidence or checks.

### 2. Classify release changes

Review in both directions: map release changes to package contracts, and revisit every package's limitations and replacement opportunities against target APIs. The `## Recheck on a Pi upgrade` entries are minimum coverage; historical evidence is not target-version proof. Apply the [compatibility checks](references/compatibility-checks.md) for each affected area. For replacement candidates, also apply the [Pi API reuse checks](../_aux/audit-reusability/references/pi-apis.md). Apply the [private hook replacement](references/compatibility-checks.md#private-hook-replacement) check to every private hook, even when the release does not change it.

Give each Pi-family package that the target introduces a disposition: whether extensions can import it at runtime, from the target's `docs/extensions.md#available-imports`, and whether to adopt it.

For every package, record affected paths and consumers, old and target contracts, versioned evidence, and performed or proposed checks. Classify each result, and support the disposition of every package, new Pi-family package, and relevant release change with target-version evidence or a named evidence gap:

| Classification     | Meaning                                                                                                    |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| Required migration | Needed to preserve the supported contract.                                                                 |
| Optional adoption  | A verified target API can replace local code while preserving policy. Identify the API and removable code. |
| Unaffected         | Target-version evidence establishes continued compatibility.                                               |
| Unresolved         | Missing evidence prevents a conclusion.                                                                    |

Keep target-specific results in the handoff. Reusable checklist changes belong to an authorised migration when contracts or limitations change.

### 3. Resolve consequential decisions

Pause material policy or significant user-visible choices, such as billable background requests, fallback and authentication, clipboard transports, security-sensitive shell behaviour, and persistent settings migrations. Explain old and new behaviour, affected features, consequences, options, and a recommendation. Continue independent authorised work; routine compatible substitutions need no further approval, and resolved decisions need no repeat approval. Resolve every consequential choice, or record it as blocking only the affected work.

Personal-setting changes and validation with paid providers or real credentials require explicit authorisation. Report consequential cache defaults rather than silently changing them. Prior-release decisions do not authorise changes for another release. For audit or planning requests, proceed to handoff with recommendations and unresolved choices, without applying changes.

### 4. Apply the migration

1. Use `vp update` under [dependency conventions](../../../docs/development.md#dependencies). Update the shared Pi [catalog](../../../pnpm-workspace.yaml) and [lockfile](../../../pnpm-lock.yaml); restore root `catalog:` references if the update replaces them with literals.
2. In `minimumReleaseAgeExclude`, add Pi-family packages the target introduces and remove Pi-family names absent from the lockfile; preserve unrelated exclusions. Review transitive scope and verify installed, not merely declared, versions.
3. Capture upgraded-dependency failures before adaptation, including [changed host fingerprints](references/compatibility-checks.md#host-fingerprints). Verify listed invariants under [testing conventions](../../../docs/agents/testing.md#coverage).
4. Migrate runtime, every affected consumer (including shared consumers), helpers, providers, and tests together. Use real offline Pi where stubs miss normalisation or authentication, such as an in-memory model runtime with a scripted provider.
5. Update the fingerprints, each package's `## Recheck on a Pi upgrade` entries and `AGENTS.md`, and user documentation whose contracts changed. Keep target-specific evidence in the handoff, not in the docs; local fixtures do not prove live-provider or external-adapter compatibility.

Record unresolved or blocked work rather than treating it as complete.

### 5. Verify the result

Follow [required verification](../../../docs/agents/verification.md). Start with [focused checks](../../../docs/development.md#focused-validation), fix migration failures, then run the documented workspace-wide checks and tests for the shared upgrade.

Select behavioural checks from the affected [compatibility areas](references/compatibility-checks.md) so that every affected contract and consumer has verification evidence, and run the manual checks in each affected package's `docs/testing.md`. Distinguish source, automated, terminal, and external evidence; report unavailable checks, and explicitly identify unverified terminal, external, or platform behaviour. Failed required checks leave the migration incomplete.

### 6. Hand off the result

Report target and resolved versions, dispositions for every package, migrations and adoption opportunities, private hooks without a full public replacement and the Pi APIs they need, each consequential decision with its options and recommendation as stage 3 requires, personal-setting and upstream-default changes, red/green evidence, every evidence gap, and [verification results](../../../docs/agents/verification.md). Separate completed work from proposed work and blockers.
