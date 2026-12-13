import { stripVTControlCharacters } from "node:util";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { Text } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import piTodo from "../src/index.ts";

const PAGE_DOWN = "\u001b[6~";
const PAGE_UP = "\u001b[5~";
const ENTER = "\r";
const TODOS = 40;

const settle = (check: () => void) => vi.waitFor(check, { interval: 5, timeout: STEP_TIMEOUT_MS });

const description = (todo: number) =>
  Array.from(
    { length: 30 },
    (_, line) => `Todo ${todo} detail line ${String(line + 1).padStart(2, "0")}`
  ).join("\n");

it("pages the fullscreen todo browser without scrolling the transcript", async () => {
  const fixture = await hostFixture(
    [
      (pi) =>
        piTodo(pi, {
          argv: ["node", "pi"],
          stdinIsTTY: true,
          stdoutIsTTY: true,
          title: "pi"
        })
    ],
    "fullscreen"
  );
  onTestFinished(fixture.dispose);
  const { session, host, terminal, transcript, views } = fixture;
  const { send: input } = await fixture.start();

  const faux = fauxProvider({ provider: "todo-fixture", models: [{ id: "offline" }] });
  fixture.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());
  faux.setResponses([
    fauxAssistantMessage(
      Array.from({ length: TODOS }, (_, index) =>
        fauxToolCall("todo", {
          action: "create",
          subject: `Fixture todo ${index + 1}`,
          description: description(index + 1)
        })
      )
    ),
    fauxAssistantMessage("Created the todos.")
  ]);
  await session.prompt("Create the todos");
  host.documentContainer.addChild(
    new Text(Array.from({ length: 200 }, (_, line) => `Transcript line ${line}`).join("\n"))
  );
  host.ui.requestRender();
  await settle(() => expect(transcript.scrollTop).toBeGreaterThan(100));
  transcript.scrollBy(-50);

  const shown = () =>
    stripVTControlCharacters(views.at(-1)?.render(terminal.columns).join("\n") ?? "");
  const todos = session.extensionRunner.getCommand("todos");
  if (!todos) throw new Error("pi-todo registered no /todos command.");
  const browsing = todos.handler("", session.extensionRunner.createCommandContext());
  await settle(() => expect(shown()).toContain(`(1/${TODOS})`));
  const scrollTop = transcript.scrollTop;
  expect(transcript.isFollowingEnd).toBe(false);
  expect(host.ui.hasOverlay()).toBe(false);

  expect(shown()).toMatch(/#1 Fixture todo 1\s*$/m);
  input(PAGE_DOWN);
  input(PAGE_DOWN);
  await settle(() => expect(shown()).not.toContain(`(1/${TODOS})`));
  expect(shown()).not.toMatch(/#1 Fixture todo 1\s*$/m);
  expect(transcript.scrollTop).toBe(scrollTop);
  input(PAGE_UP);
  input(PAGE_UP);
  await settle(() => expect(shown()).toContain(`(1/${TODOS})`));
  expect(transcript.scrollTop).toBe(scrollTop);

  input(ENTER);
  await settle(() => expect(shown()).toContain("Todo 1 detail line 01"));
  input(PAGE_DOWN);
  await settle(() => expect(shown()).not.toContain("Todo 1 detail line 01"));
  expect(shown()).toContain("Todo #1");
  expect(transcript.scrollTop).toBe(scrollTop);
  input(PAGE_UP);
  await settle(() => expect(shown()).toContain("Todo 1 detail line 01"));
  expect(transcript.scrollTop).toBe(scrollTop);
  expect(host.ui.hasOverlay()).toBe(false);

  input("\u001b");
  input("\u001b");
  await browsing;
});
