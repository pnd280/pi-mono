---
name: changelog
description: Write a version changelog in changelog/<version>.md from its commit range, checked against the code.
disable-model-invocation: true
metadata:
  opencode/autoinvoke: false
---

# Write changelog

The _primary source_ is the diff of the range and the checked-out code; commit messages only index it. Leave `changelog/<version>.md` uncommitted; Git and GitHub actions require a separate request.

1. Fix `<version>` and the range. Take `<version>` from the request, or from the root `package.json` when it is above the latest `v*` tag; otherwise ask. Each `v*` tag sits on a `release` build commit whose message `chore(release): build <sha>` names the source commit it built; starting from that commit avoids listing the build history:

   ```sh
   tag=$(git tag --list 'v*' --sort=-v:refname | head -1)
   base=$(git log -1 --format=%s "$tag" | sed -n 's/^chore(release): build //p')
   test -n "$base" && git merge-base --is-ancestor "$base" HEAD
   git log --format="%h %s" "$base..HEAD"
   ```

   Stop and ask for the baseline commit if no tag or valid ancestor `base` resolves. Done when `<version>`, the verified `base` SHA, and the commit list are established.

2. Check every commit in the range against the primary source: package exports, runtime dependencies, catalog and lockfile updates; settings keys, CLI flags, slash commands, shortcuts, defaults, and behaviour; persisted entry and message types and replay or configuration migrations; and the supported Pi host version (from locked packages and compatibility docs) with the latest compatible release tag. Done when every commit maps to checked facts or is marked internal.

3. Write `changelog/<version>.md` following [documentation conventions](../../../docs/documentation.md) and matching the previous changelog's heading, section order, and flat-bullet form, keeping only non-empty sections:
   - Prefix single-extension bullets with `<package-name>:`; end every bullet with the short commit SHA(s) from the range in parentheses.
   - State concrete behaviour and link the owning doc for rules, limits, and edge-case matrices.
   - For a Pi host upgrade, write a breaking bullet with the target Pi version, `pi update` before `pi update --extensions`, the latest compatible tag, and `[Install](../README.md#install)`. Put Pi dependency bumps without extension behaviour changes under `## Workspace`.
   - In `## Workspace`, report the test total change from the previous changelog to `vpr test:count`.

   Done when every material change in the range has a source-checked bullet ending with its SHA.

4. Have a read-only review subagent (or review directly when delegation is unavailable) compare `changelog/<version>.md` against the range diff and check every claim, link, SHA, and test count against the primary source; on large ranges, inspect per commit or per package. Triage confirmed findings for materiality and conciseness, then apply the accepted edits. Done when every finding is resolved and the Markdown checks of [verification](../../../docs/agents/verification.md) pass.
