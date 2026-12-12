# Built-in codemode adapter contract

[Built-in codemode adapter](README.md) · [Adapter development](../../../../docs/adapters.md)

## Display

- The call list comes from `details.calls`, also in partial results. A result without valid `details.calls` shows no call list.
- The call list never reads the result's `nestedCalls`; the [nested execution checklist](../../../../docs/pi-compatibility.md#nested-execution) states what Pi records there.
- Each row takes its name, status, `error`, and time from its record's `name`, `status`, `error`, and `durationMs`, also for a call into a pending MCP namespace. The [codemode card guide](../../../../docs/tools.md#codemode) describes how pending calls and discovery results appear.
- The compact truncation warning and "Saved output" reference come from `details.fullOutputPath`, which Pi sets only for truncated output that it saved.
- The script time comes from Pi's `durationMs`, not from the `Wall time` line of Pi's script header.

## Limitations

The adapter does not parse Pi's argument previews. The shared [prohibited actions](../../../../docs/adapters.md#prohibited-actions) apply.
