<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png" />
  <img alt="Good defaults, engineered with care. 17 extensions for the Pi coding agent, shown in a sample Pi session with a subagent card, compact tool cards, a diff of the edit, and a run summary." src="docs/assets/hero-light.png" />
</picture>

# pi-mono

[![Pi 1.8.0](https://img.shields.io/badge/Pi-1.8.0-111111)](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)

pi-mono is a monorepo of opinionated [extensions](#extensions) for the [Pi coding agent](https://github.com/earendil-works/pi/tree/main/packages/coding-agent). You can use them in two ways:

- [Install the package](#install): install the prebuilt `release` branch directly with Pi and use the extensions as they are.
- [Clone the workspace](#clone-the-workspace): fork or clone this repository to edit, remove, or add extensions. The workspace has instructions and skills for coding agents, so Pi can make the changes for you.

Only Linux support is guaranteed. Windows and macOS are not thoroughly tested.

## Extensions

| Extension                                                                      | What it does                                                                                          |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| [pi-subagents](packages/extensions/pi-subagents/README.md)                     | Delegates foreground and background work to resumable Pi processes, with task views and cancellation. |
| [pi-smart-compact](packages/extensions/pi-smart-compact/README.md)             | Lets the model compact its own context mid-task, so long tasks keep going.                            |
| [pi-skills](packages/extensions/pi-skills/README.md)                           | Turns `/skill:<name>` anywhere in a prompt into a file link, with **Tab** completion.                 |
| [pi-t3-skills](packages/extensions/pi-t3-skills/README.md)                     | Turns T3 Code's `$name` skill chips into file links instead of pasted skill contents.                 |
| [pi-tool-display](packages/extensions/pi-tool-display/README.md)               | Shows tool calls as compact, expandable cards with file diffs.                                        |
| [pi-nested-instructions](packages/extensions/pi-nested-instructions/README.md) | Loads `AGENTS.md` files and skills from subdirectories when the model starts working in them.         |
| [pi-profiles](packages/extensions/pi-profiles/README.md)                       | Switches the model, thinking level, tools, instructions, and MCP servers together with one key.       |
| [pi-null-args](packages/extensions/pi-null-args/README.md)                     | Drops optional tool arguments that a model sent as the text `"null"`, so Pi doesn't reject the call.  |
| [pi-read](packages/extensions/pi-read/README.md)                               | Lets the model select and highlight an exact span of a file when reading it.                          |
| [pi-model-prompt](packages/extensions/pi-model-prompt/README.md)               | Appends different system instructions depending on the model.                                         |
| [pi-todo](packages/extensions/pi-todo/README.md)                               | Gives the model a todo list, shown in a widget and a `/todos` browser and saved in the session.       |
| [pi-prompt-manager](packages/extensions/pi-prompt-manager/README.md)           | Keeps searchable prompt history and saved drafts per directory.                                       |
| [pi-session-utils](packages/extensions/pi-session-utils/README.md)             | Saves unsaved sessions, starts empty child sessions, and names sessions automatically.                |
| [pi-abort-guard](packages/extensions/pi-abort-guard/README.md)                 | Stops a running agent only on a second **Escape**, so one stray press doesn't end the turn.           |
| [pi-agent-summary](packages/extensions/pi-agent-summary/README.md)             | Adds a one-line summary after each run: time, models, and commands.                                   |
| [pi-editor-widgets](packages/extensions/pi-editor-widgets/README.md)           | Moves widgets and statuses above the editor, below it, or into the footer.                            |
| [pi-sysprompt-rewrite](packages/extensions/pi-sysprompt-rewrite/README.md)     | Rewrites system prompt sections with regex rules, and can move Pi's docs section to a temporary file. |

## Install

The extensions require Pi to run on Node.js 24 or later, a higher minimum than Pi's own. On an older Node.js, some features fail with errors. At startup, Pi shows a `pi-mono:` warning in the interactive terminal and sends it to RPC clients as a notification. Print and JSON modes omit this warning.

Install all extensions directly as one Pi package from the `release` branch, without cloning the repository or installing development files:

```sh
pi install git:github.com/pnd280/pi-mono@release
```

To try the extensions for one session without installing them, run `pi -e git:github.com/pnd280/pi-mono@release`.

### Select extensions

To load only some extensions, install the package and turn the others off with `pi config`. Or list the extensions to load in `~/.pi/agent/settings.json`:

```json
{
  "packages": [
    {
      "source": "git:github.com/pnd280/pi-mono@release",
      "extensions": [
        "node-engine-notice.ts",
        "extensions/pi-todo/index.ts",
        "extensions/pi-read/index.ts"
      ]
    }
  ]
}
```

Write each path in full, because `index.ts` alone matches every extension. `node-engine-notice.ts` shows the Node.js notice; leave it out to load no notice. Pi's [package filters](https://pi.dev/docs/latest/packages#select-package-resources) describe the other pattern forms.

### Updates and versions

`pi update --extensions` moves the installation to the newest `release` commit. `pi update` alone updates only Pi. Pi counts a source with a branch as pinned, so it doesn't report new commits at startup.

To stay on one version, install its tag, such as `git:github.com/pnd280/pi-mono@v0.1.0`. `pi update --extensions` keeps a tag; to change the version, install another tag. To stay on a build between versions, install its commit with the full 40-character hash. Pi fetches the ref again on update, and Git can't fetch an abbreviated hash.

The extensions require the Pi version on the badge at the top of this page. To upgrade, run `pi update` first, then `pi update --extensions`. On an older Pi, pi-editor-widgets and pi-smart-compact show a warning about the Pi version in the TUI, and pi-tool-display warns that it keeps Pi's native rendering. In print mode, only pi-tool-display can warn, on stderr, when it cannot observe Pi's native tools. To keep an older Pi, install the tag of the last version that supports it, such as `git:github.com/pnd280/pi-mono@v0.1.3` for Pi 1.5.0. The [changelogs](changelog/) name the Pi version that each version requires.

### Startup warnings

In the interactive terminal, with the default settings, Pi shows two warnings at startup when all extensions are loaded. [Install](#install) describes the Node.js warning. pi-profiles replaces Pi's built-in `tool-search` extension; its [side effects](packages/extensions/pi-profiles/README.md#side-effects) section tells how to stop the warning. With the default settings, pi-prompt-manager takes **Ctrl+R** from session renaming; its [configuration](packages/extensions/pi-prompt-manager/README.md#configuration) sets other keys.

## Clone the workspace

To edit the extensions, remove them, or add your own, fork or clone this repository instead of using the prebuilt package. The workspace is the source of the `release` branch, so your copy has the same extensions, tests, and checks.

### Setup

Use Node.js from [.node-version](.node-version) and the [Vite+ CLI (`vp`)](https://viteplus.dev/guide/). Clone the repository, then run from its root:

```sh
git clone https://github.com/pnd280/pi-mono.git
cd pi-mono
vp install --frozen-lockfile
```

Pi loads extensions from their TypeScript source, so there's no build step.

### Load local extensions

Run the workspace copy of Pi with an extension directory:

```sh
vp exec pi -e ./packages/extensions/pi-tool-display
```

Repeat `-e` to load more extensions. To keep local extensions loaded across launches, install their package directories by path as Pi's [package installation](https://pi.dev/docs/latest/packages#install-and-manage-packages) describes.

Links to published Pi documentation point to the latest version, which can be newer than the version that this workspace uses. Maintainers can check the [installed API references](docs/agents/pi-docs.md) for the pinned version.

### Publish from your fork

To use your changes without publishing a branch, [load local extensions](#load-local-extensions) from your clone.

Each push to `master` runs the [release workflow](docs/development.md#release-branch), which checks the workspace and builds the `release` branch. In a fork, the workflow runs only the checks. To publish a `release` branch from your fork:

1. Enable workflows on the fork's Actions tab. GitHub turns them off in a new fork.
2. Remove the fork condition from the `release` job in [release.yml](.github/workflows/release.yml). A repository that is not a GitHub fork publishes without this change.
3. Push to `master`. The next successful run creates the `release` branch if it does not exist.
4. [Install](#install) that branch with your repository in place of `pnd280/pi-mono`.

### Development

- [Development](docs/development.md): workspace checks, tooling, and dependencies.
- [Architecture](docs/architecture.md): package layers and feature ownership.
- Pi's [extension documentation](https://pi.dev/docs/latest/extensions) and the workspace's [Pi API contracts](docs/agents/pi-apis.md): writing extension code against Pi's API.
