# pi-nested-instructions

Pi on its own doesn't find instruction files or skill folders in subdirectories of the working directory. pi-nested-instructions loads `AGENTS.md` files and lists skills from subdirectories as the model starts working in them, and has no settings.

For example, when the model reads `packages/api/src/server.ts`, the instructions in `packages/api/AGENTS.md` are added before its next request, and, in a trusted project, so is a list of the skills in `packages/api/.agents/skills/`.

## Controls

| Control                               | Effect                                                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `/skill:<name>`                       | Pi's command and its completion also cover nested skills, from the first prompt.                                                    |
| `/reload`, `/new`, `/resume`, `/fork` | Also search for skill folders in subdirectories again, and refresh the instructions and skill lists still in the session's context. |
| `--no-context-files`                  | Doesn't stop nested instructions. To disable them, don't load this extension.                                                       |
| `--no-skills`                         | Doesn't stop nested skills. To disable them, don't load this extension.                                                             |

## Usage

Use the native `read`, `ls`, `grep`, `find`, and `bash` tools as usual, directly or from a codemode script. After each tool batch, pi-nested-instructions adds what it newly found for the next model request, from the broadest directory to the narrowest. It never interrupts the calls, runs commands, or reads tool results.

### Which directories count

A tool input selects the directories below the working directory that it addresses, and their parents up to the working directory. The working directory itself, and paths outside it, are Pi's.

- `read` and `grep` paths, `ls` and `find` directories, and the fixed directory prefix of a `find` pattern or `grep` glob before the first wildcard count. Search patterns and file lists in results don't.
- A `bash` command is parsed, not run. Paths in `cd`, `ls`, `cat`, `head`, `tail`, `sed`, `awk`, `grep`, `rg`, `find`, and `fd` count. A command with variables, assignments, subshells or other compound commands, background jobs, or here-documents gives no paths at all; `source`, `eval`, `exec`, and a `cd` to anything but one literal path stop inference for the rest of the command.
- Paths are taken as written, before Pi coerces them, so a path that isn't a string gives nothing.
- On Windows, `/c/dir`, `/mnt/c/dir`, and `/cygdrive/c/dir` read as `C:\dir`. In `bash`, other POSIX-rooted paths such as `/tmp/pkg` give nothing.

### Instructions

In each selected directory, the first readable file of `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, and `CLAUDE.MD` loads, as in Pi's own order. The model receives it as a _notice_: a user message that starts with a note that Pi sent it automatically, then gives the file in a `<project_instructions path="…">` tag, as Pi does at startup.

- Symlinks are followed, but scope follows the path as written: the ancestors of a symlink's target are not searched.
- Git-ignored directories such as `node_modules` count, so reading a dependency's files can load its instructions. Project trust doesn't stop instructions, as it doesn't stop Pi's.
- When the model reads an instruction file itself, even if the read fails, that file gets no notice. A preferred file in the same directory, such as `AGENTS.override.md`, still loads.
- A nested instruction file that is a symlink to a file Pi loaded at startup can deliver the same instructions twice.

### Skills

A _nested skill_ is a skill in `.agents/skills/` or `.pi/skills/` of a directory below the working directory. In a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust), a search at session start registers nested skills with Pi, so `/skill:<name>` works at once, and [pi-skills](../pi-skills/README.md) resolves their references and T3 Code chips. When a tool input reaches a directory with skills, the model receives the directory's skills as a _skill listing_, Pi's `<available_skills>` list, instead of in the system prompt.

- Pi asks for a trust decision only when the working directory or a parent has project resources, so a project whose only skill folders are nested is trusted without a prompt unless you saved a decision. In an untrusted project, no nested skill is registered or listed.
- The search has no depth limit. It doesn't run when the working directory is your home directory or above it.
- It skips directories whose names start with a dot, `node_modules`, and directories that a `.gitignore`, `.ignore`, or `.fdignore` excludes, read from the working directory, every searched directory, and the directories above up to the repository root. Matching ignores case. Git's global excludes and `.git/info/exclude` are not read.
- It never enters a symlinked directory. A skill folder that is a symlink counts only when it resolves inside the working directory.
- In a skill folder, a `SKILL.md` at any depth, or a `.md` file with a `description` directly inside the folder, is a skill.
- Pi's own skills win a name collision, then the nested directory nearest the working directory, then alphabetical order, with `.pi/skills/` before `.agents/skills/`. Pi shows its usual collision warning.
- A skill with `disable-model-invocation: true` is not listed, but `/skill:<name>` still loads it. A skill added after the search can be listed, but becomes a command only after `/reload`.
- A directory with more than 4,096 skills, a name over 1,024 characters, or a description over 65,536 characters gets no listing; its skills stay commands.
- Pi's base prompt and `ctx.getSystemPrompt()` outside a run still include nested skills. An extension that loads earlier and replaces the system prompt keeps them in its runs, so load pi-nested-instructions before it.

### Compaction, branching, and reload

- When compaction, branch navigation, or a context edit removes or changes a notice or listing, or the read that stopped one, a later tool input loads the directory again. Until then, a notice keeps the content it delivered.
- When a session starts, the directories still shown in context are refreshed: a changed file or skill list gets an update, and a removed one gets a removal message. Directories that compaction removed are not restored.

### Display

With [pi-tool-display](../pi-tool-display/README.md) loaded, notices and skill listings show as compact cards you can expand. Otherwise, Pi's default renderer shows the full message text as Markdown, including any terminal control characters in the instruction files and skill descriptions.

## Side effects

- At session start in a trusted project, the skill search reads the directories below the working directory and their ignore files, and Pi waits for it before the first prompt.
- Notices, skill listings, and metadata entries for direct reads are saved in the session.
