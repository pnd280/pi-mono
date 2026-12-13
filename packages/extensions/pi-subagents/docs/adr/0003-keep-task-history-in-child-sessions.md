# Keep task history only in child sessions

[pi-subagents](../../README.md)

Each task keeps one Pi session file, the child file, for its whole life, and that file is the only copy of the task's conversation. The supervisor stores only what the child file cannot show.

## Problem

Copying child history into checkpoints and supervisor entries cost a full copy per child message: one workstation held 3.6 GB in 4,793 checkpoint files, and one supervisor session held 2,244 task entries. Pi session files are append-only trees with stable entry IDs, so the child file can carry the history alone, but Pi does not lock session files and a child can outlive its supervisor.

## Decision

### Records

- The child appends a `pi-subagents.marker` at the start of each run; a run's entries are those whose nearest marker ancestor is its marker.
- The supervisor appends `pi-subagents.run` after the child acknowledges `begin`, and `pi-subagents.end` after it observes the child exit. It writes no task state while a run is live, so runs stopped by navigation, exit, or a crash have no `end` and recover as `cancelled`.
- `end.usage` is the child's `get_session_stats` minus a baseline read after `begin`, because Pi's statistics cover every entry in the file, including earlier runs and abandoned branches.
- `end.outcome` comes from the assistant events, not the exit code: a child that ends with a provider error still exits with code 0 after stdin EOF.

### Run lifecycle

- `/subagents begin` must return an acknowledgement through the coordination channel. A `handled` response is not success, because Pi reports `handled` when a command handler throws.
- After `begin`, the child cancels tree navigation, fork, and session switch, so a run is one chain under its marker and its final leaf is unambiguous.
- A resume walks up from the run's last entry past unanswered user and custom messages, because Pi moves a leaf that selects such a message to its parent, and past `custom` entries other than run markers, because a resumed child's extensions can append them at the file's latest leaf before `begin` navigates; they would extend another run, and a later resume of that run would restore their state, such as a pi-profiles selection from another run's flags.
- The supervisor writes a new task's child file before it starts the child: the header of `SessionManager.create`, which names the supervisor's session as parent. The child opens it with `--session`, because the `new_session` command that could set the parent replaces the startup session, so every extension would load and start twice.
- Under a supervisor without a session file, the child's Pi names the file, and `Run.begin` creates its directory before taking the lease, because Pi creates that directory only with the first session file.
- A resume refuses a child file whose recorded working directory differs from the supervisor's, because Pi opens the file in that directory while the child takes the supervisor's trust decision.
- Live runs are read from the child file, not with `get_entries`: Pi answers an uncursored `get_entries` in one RPC record, and a session near the 64 MiB record limit would fail the connection and the task.

### Writer lease

- A second writer could create duplicate 8-character entry IDs, because Pi makes IDs unique only among the entries that its own process loaded. The lease is the directory `<canonical child file>.lease/`, where each contender publishes an entry with its process IDs through a rename and then lists the directory.
- A contender holds the lease only when no other entry names a live process. An unparsable entry counts as live, and a Linux zombie does not. Two contenders can both fail; two holders are impossible.
- A contender deletes a dead entry only if its device and inode still match the entry it checked, because the holder replaces its entry to add the child's PID.
- An entry that its holder could not remove is remembered as released in a set stored on `process` under `Symbol.for`, because Pi reloads extension modules in the same process and a module-level set would be lost. The active child run is kept on `process` for the same reason, and so are the process depth and task ID: the first load removes their environment variables so that shell tools do not inherit them.

### Coordination

- Children and supervisors exchange coordination messages only on the RPC streams: the child through `ctx.ui.setStatus` with a reserved key, the supervisor through reserved `/subagents` subcommands. Nothing is persisted.
- Slot requests do not use `ctx.ui.input`: Pi drops a timed-out dialog only in the child and ignores a late answer, so the supervisor could not learn that a grant was refused.
- The supervisor does not close a child's stdin while a coordination request with it is pending.
