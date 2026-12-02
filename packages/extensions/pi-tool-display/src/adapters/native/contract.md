# Native adapter contract

[Native adapter](README.md) · [Adapter development](../../../docs/adapters.md)

Adapter maintainers use this contract when they change native argument or result handling. [Native tool cards](../../../docs/tools.md#native-tools) describes what users see, and the shared exploration-group, target-formatting, and result rules of [tool card presentation](../../../docs/presentation.md) apply.

## Arguments and results

Successful edits use `details.patch` in unified format. Numbered `details.diff` is not interpreted. Write arguments alone do not establish creation, previous contents, or a successful change.

A read's `details.imageUnsupportedByModel` names the model that received a placeholder instead of the image, and produces the read warning. Image captions establish only Pi's exact omission notes; other caption lines stay ordinary text.

## Display

Concrete targets use Pi's Unicode-space normalisation before lexical resolution for headings, exploration scopes, and summary identities. Arguments remain unchanged; search patterns and globs remain literal. The [pi-read adapter](../pi-read/README.md) shares this native path policy. Custom adapters do not inherit it. The adapter keeps its own copy of the normalisation because `@earendil-works/pi-coding-agent` does not export Pi's helper.

## Limitations

### Text-envelope provenance

In retained native results, literal text identical to a complete native placeholder or trailer cannot be distinguished from the generated envelope. Read recovery notices use the same exact trailer recognition as expanded bodies; similar phrases embedded in source remain source. Text that looks like a shell placeholder or truncation notice receives the same styling. None of these text matches establishes an operation outcome.

Live and saved-output previews [distinguish generated omissions from process text](../../../docs/presentation.md#notices-and-colours).
