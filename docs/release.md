# Release a version

[Workspace development](development.md)

Work happens on `dev`. A version reaches `master` through a pull request from `dev`.

1. Write `changelog/<version>.md` by invoking the [changelog skill](../.agents/skills/changelog/SKILL.md) with the target version.
2. Raise `version` in the root `package.json`, and commit it with the changelog.
3. Open the pull request from `dev` to `master`. Use absolute links in its body, because relative links do not resolve there.
4. Merge with a merge commit. The `release` job then builds the tree and adds the tag.
5. Write the release notes to `.tmp/release-notes.md`: the changelog without its title, with each relative link changed to `https://github.com/pnd280/pi-mono/blob/<sha>/<path>`, where `<sha>` is the commit that the `v<version>` build commit names (`chore(release): build <sha>`). Then, from a checkout of that `<sha>`, so that the manifest names the released version, publish the GitHub release for the tag:

   ```sh
   version=$(node -p "require('./package.json').version")
   gh release create "v$version" --verify-tag --title "v$version" --notes-file .tmp/release-notes.md
   ```
