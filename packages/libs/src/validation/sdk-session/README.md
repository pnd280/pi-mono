# Offline SDK session fixture

[Offline validation](../../../README.md#offline-validation)

An e2e test that drives extensions through a real Pi SDK session, without a terminal, needs an isolated workspace, an offline model runtime, and teardown. `createSdkWorkspace` and `createSdkSession` from `@pi-mono/libs/validation/sdk-session` supply them. Use the [interactive host](../interactive-host/README.md) instead when the test needs Pi's TUI.

## Behaviour

- `createSdkWorkspace(prefix)` creates a [validation workspace](../pi-process/README.md) and isolates the environment as [`isolateEnvironment`](../pi-process/README.md) does. When the test finishes, it removes the workspace and restores every environment stub of the test, including the caller's. Stub other environment values after the call.
- `createSdkSession(workspace, options)` loads only the given extension factories in order, with no discovery of extensions, skills, prompt templates, themes, or context files, and fails the test if one fails to load. The model runtime registers only the caller's provider and makes no model network requests. The session has no tools and uses thinking level `off`; settings disable compaction and retry. Pi's default UI context is used, with the members in `ui` replaced.
- The session binds in the caller's `mode`. `errors` collects the errors that extension handlers report.
- When the test finishes, the session receives `session_shutdown` and is disposed, before the workspace is removed.

## Usage

```ts
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";

const workspace = await createSdkWorkspace("pi-example-test-");
await writeFile(join(workspace.agentDir, "settings.json"), settings);
const faux = fauxProvider();
faux.setResponses([fauxAssistantMessage("Offline response")]);
const { session, errors } = await createSdkSession(workspace, {
  extensions: [example],
  provider: faux.provider,
  model: faux.getModel(),
  projectTrusted: true,
  mode: "rpc"
});

await session.prompt("hello");
expect(errors).toEqual([]);
```

## Caller responsibilities

- Call both functions inside a test.
- Own fixture files, settings, project trust, the provider and its responses, the session manager for on-disk sessions, and every assertion.
