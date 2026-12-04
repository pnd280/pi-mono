# Automatic session naming

[pi-session-utils](../README.md) · [Configuration](../README.md#configuration)

Naming needs the `titleModel` [configuration](../README.md#configuration), and automatic attempts also need `autoTitle` set to `true`; saving and child sessions don't.

## Attempts

- With `autoTitle` on, an unnamed session gets at most one automatic attempt per load, made silently when Pi prepares the model request after saving a user message, if the saved session projection holds non-empty user text. Loading or reloading allows another attempt, at the next user message.
- A session that isn't saved to a file, such as one started with `--no-session`, gets no automatic attempt. After `/sesh persist`, the same automatic naming rules apply to the saved session.
- An automatic title is saved only when the agent finishes running without an abort.
- `/sesh auto-name` generates a new title at any time, even while the agent is running.
- Setting or clearing a name yourself stops automatic naming. [Cancellation and retries](#cancellation-and-retries) says when naming resumes.
- Generation times out after 15 seconds and isn't retried. If it fails, the name is unchanged.

## What is sent

| Trigger           | Text from the current branch's saved session projection sent to the model       |
| ----------------- | ------------------------------------------------------------------------------- |
| Automatic         | The first 4,000 characters of the first non-empty user request.                 |
| `/sesh auto-name` | The newest 4,000 characters of user and assistant text, in chronological order. |

Naming reads the saved session projection of the current branch, which Pi builds from saved messages, message replacements, context edits, and compaction. It does not see per-request transforms, such as filtering by another extension's `context` handler or a provider hook, and an automatic attempt starts even if the conversation request then fails. Images, tool output, and thinking are never sent. Titles are at most 80 characters.

## Cancellation and retries

These events cancel a generation that is in progress:

| Event                           | Effect on automatic naming                                                 |
| ------------------------------- | -------------------------------------------------------------------------- |
| Setting or clearing a name      | Stops automatic naming until the session is loaded or reloaded.            |
| Completing a tree navigation    | No other automatic attempt. Use `/sesh auto-name` for the selected branch. |
| Aborting the agent run          | Discards its automatic title, even a generated one, with no other attempt. |
| Running `/sesh auto-name`       | A new generation replaces any earlier one, even while the agent runs.      |
| Running `/sesh auto-name clear` | Cancels generation and clears the title, even while the agent runs.        |
| Ending or replacing the session | Cancels generation without saving its title.                               |

A generation that finishes while a tree navigation is still in progress, for example during its branch summary, saves its title as if it had finished just before the navigation. A navigation that another extension cancels doesn't affect naming.

## Cost

Pi includes recorded naming usage in the footer cost and `/session` totals, and attributes it to the provider and model reported in the response when `/session` shows a per-model breakdown.

- Naming records each response that reports usage as it arrives, even if it rejects the title or the generation was cancelled or superseded.
- A request that fails without reporting usage, for example before the provider answers, adds nothing.
- A response that arrives after the session ends, is replaced, or is reloaded isn't recorded, although the provider may still bill it.
- `/sesh persist` keeps the usage recorded on the active branch, including naming usage from before the save. Usage recorded on another branch of an unsaved session is lost, as are that branch's messages. Child sessions start without the parent's usage.

## Output modes

- In interactive and RPC modes, `/sesh auto-name` reports progress and results through Pi notifications.
- Naming also works in print, JSON, and RPC modes.
- Print and JSON modes don't wait on exit for an automatic title that is still generating when the agent finishes, so that title may not be saved.

## Settings errors

Any of these turn off naming, but not saving or child sessions:

- An unreadable or malformed settings file.
- A settings file over 1 MiB.
- An invalid value.
- An unknown key in `ext.pi-session-utils` or `titleModel`.
- A merged `titleModel` that lacks `model` or `thinkingLevel`, or `autoTitle` turned on without `titleModel`.

Automatic naming then makes no request and shows no error, and `/sesh auto-name` reports the error. Clearing still works.

Naming doesn't skip an invalid settings section and merge the remaining scopes, because ignoring an invalid override could select another title model and send conversation text to a provider you didn't choose.
