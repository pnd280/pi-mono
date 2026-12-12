# Selective-read test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

[The read test](../validation/read.test.ts) covers the guard around Pi's native `read`. [Tool display](../../pi-tool-display/docs/testing.md) owns adapter recognition and grouped rendering, and Pi owns file access and images.

## Must not regress

- **High, integration:** The replacement `read` forwards the caller's `AbortSignal` to Pi's native `read`, so an aborted call stops instead of reading the file.

## Not tested

- Selection validation, preview bounds, and the [`pi-read/result` contract](result.md) are below the severity bar. Use the manual checks.

## Manual checks

In Pi, read a file with a multiline selection that includes tabs and wide characters.

| Do                                                         | Expect                                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| View the read collapsed and expanded.                      | Context stays visible, and the preview isn't shown twice.                                          |
| Narrow the terminal.                                       | Highlighting stays on the selected span.                                                           |
| Switch between light and dark themes.                      | The highlight is readable in both.                                                                 |
| Read an image and a missing file with a selection.         | Each card matches Pi's native read apart from the selection label, and shows no selection preview. |
| Call `tools.read` with a selection from a codemode script. | The script gets the source without the selection preview.                                          |
