import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { Type } from "typebox";
import { expect, it, onTestFinished } from "vite-plus/test";

import { TodoController } from "./state/controller.ts";
import { TASK_DETAILS_VERSION, type Task } from "./state/model.ts";
import { applyTaskInput, emptyTodoState } from "./state/reducer.ts";
import { parseTodoStateSnapshot, todoStateFromBranch } from "./state/session-state.ts";
import { createTodoTool } from "./tool.ts";

const SNAPSHOT_LIMIT = 512 * 1024;

function nested(depth: number) {
  let value: Record<string, unknown> = {};
  for (let level = 0; level < depth; level += 1) value = { a: value };

  return value;
}

function sizedTasks(bytes: number): Task[] {
  const padding = { padding: "" };
  const tasks: Task[] = Array.from({ length: 128 }, (_, index) => ({
    id: index + 1,
    subject: "x",
    status: "pending",
    description: "d".repeat(4000),
    ...(index === 0 ? { metadata: padding } : {})
  }));
  padding.padding = "m".repeat(bytes - Buffer.byteLength(JSON.stringify({ tasks, nextId: 129 })));

  return tasks;
}

function snapshot(tasks: unknown, nextId: unknown, extra: object = {}) {
  return { version: TASK_DETAILS_VERSION, tasks, nextId, ...extra };
}

function todoResult(details: unknown, isError = false) {
  return { type: "message", message: { role: "toolResult", toolName: "todo", details, isError } };
}

it("persists a model-issued todo for reconstruction and hides todo from nested calls", async () => {
  const controller = new TodoController();
  let inspected = false;
  const fixture = await hostFixture([
    (pi) => {
      pi.registerTool(createTodoTool(controller));
      pi.registerTool({
        name: "probe",
        label: "Probe",
        description: "Offline fixture",
        parameters: Type.Object({}),
        async execute(_id, _args, _signal, _update, context) {
          expect(context.tools.map((tool) => tool.name)).not.toContain("todo");
          const nested = await context.executeTool("todo", {
            action: "create",
            subject: "Lost child"
          });
          expect(nested.isError).toBe(true);
          inspected = true;

          return { content: [{ type: "text", text: "inspected" }], details: undefined };
        }
      });
    }
  ]);
  onTestFinished(fixture.dispose);
  const { session } = fixture;
  await fixture.bind();
  const faux = fauxProvider({ provider: "todo-fixture", models: [{ id: "offline" }] });
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("probe", {})]),
    fauxAssistantMessage([fauxToolCall("todo", { action: "create", subject: "Retained" })]),
    fauxAssistantMessage("done")
  ]);
  await session.prompt("Create a todo");

  expect(inspected).toBe(true);
  expect(todoStateFromBranch(session.sessionManager.getBranch())).toEqual({
    tasks: [{ id: 1, subject: "Retained", status: "pending" }],
    nextId: 2
  });
});

it("leaves tasks and the next ID unchanged when a mutation is rejected on a full state", () => {
  const state = parseTodoStateSnapshot(snapshot(sizedTasks(SNAPSHOT_LIMIT), 129));
  if (!state) throw new Error("The full fixture state must be a valid snapshot.");
  const before = structuredClone(state);

  for (const [result, error] of [
    [
      applyTaskInput(state, "create", { subject: "One more" }),
      "result snapshot exceeds 524288 serialized bytes"
    ],
    [
      applyTaskInput(state, "update", { id: 1, metadata: nested(10_000) }),
      "metadata exceeds maximum depth of 8"
    ]
  ] as const) {
    expect(result.details.error).toBe(error);
    expect(result.state).toEqual(before);
    expect(parseTodoStateSnapshot(result.details)).toEqual(before);
  }
});

it("detaches returned results from live todo state", () => {
  const controller = new TodoController();
  controller.apply({ action: "create", subject: "Root", metadata: { items: ["original"] } });
  const result = controller.apply({ action: "create", subject: "Child", blockedBy: [1] });
  const [root, child] = result.details.tasks;
  const items = root?.metadata?.items;
  if (!root || !Array.isArray(items) || !child?.blockedBy)
    throw new Error("Fixture arrays are missing.");

  root.subject = "Changed result";
  items.push("Changed result");
  child.blockedBy.push(99);

  const expected = [
    { id: 1, subject: "Root", status: "pending", metadata: { items: ["original"] } },
    { id: 2, subject: "Child", status: "pending", blockedBy: [1] }
  ];
  expect(controller.getTodos()).toEqual(expected);
  expect(controller.apply({ action: "list" }).details.tasks).toEqual(expected);
});

it.each([
  ["an older snapshot version", { ...snapshot([], 1), version: 1 }],
  [
    "an envelope over budget through a discarded field",
    snapshot([], 1, { discarded: "x".repeat(SNAPSHOT_LIMIT + 64 * 1024) })
  ],
  ["a state over the snapshot budget", snapshot(sizedTasks(SNAPSHOT_LIMIT + 1024), 129)]
])("replay skips %s and keeps the latest valid snapshot", (_case, rejected) => {
  const valid = snapshot([{ id: 1, subject: "Kept", status: "pending" }], 2);

  expect(parseTodoStateSnapshot(rejected)).toBeUndefined();
  expect(todoStateFromBranch([todoResult(valid), todoResult(rejected)])).toEqual({
    tasks: valid.tasks,
    nextId: 2
  });
});

it("replays the latest valid result, ignoring error results and other tools, or empty state without one", () => {
  const valid = snapshot([{ id: 1, subject: "Kept", status: "pending" }], 2);
  const empty = snapshot([], 1);

  expect(
    todoStateFromBranch([
      todoResult(valid),
      todoResult(empty, true),
      { type: "message", message: { role: "toolResult", toolName: "bash", details: empty } }
    ])
  ).toEqual({ tasks: valid.tasks, nextId: 2 });
  expect(todoStateFromBranch([todoResult(valid), todoResult(empty)])).toEqual(emptyTodoState());
  expect(
    todoStateFromBranch([todoResult(snapshot("invalid", 2)), todoResult(valid, true)])
  ).toEqual({ tasks: [], nextId: 1 });
});

it("stores a __proto__ metadata key as an own property and removes it with null", () => {
  const sharedPrototype = Object.getOwnPropertyDescriptors(Object.prototype);
  const created = applyTaskInput(emptyTodoState(), "create", {
    subject: "Task",
    metadata: { kept: 1 }
  }).state;
  const updated = applyTaskInput(created, "update", {
    id: 1,
    metadata: Object.fromEntries([["__proto__", { polluted: true }]])
  });
  expect(updated.details.error).toBeUndefined();
  const metadata = updated.state.tasks[0]?.metadata ?? {};
  expect(Object.getOwnPropertyDescriptor(metadata, "__proto__")?.value).toEqual({
    polluted: true
  });
  expect(Object.getPrototypeOf(metadata)).toBe(Object.prototype);
  expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(sharedPrototype);

  const removed = applyTaskInput(updated.state, "update", {
    id: 1,
    metadata: Object.fromEntries([["__proto__", null]])
  });
  expect(removed.details.error).toBeUndefined();
  const remaining = removed.state.tasks[0]?.metadata ?? {};
  expect(Object.keys(remaining)).toEqual(["kept"]);
  expect(Object.hasOwn(remaining, "__proto__")).toBe(false);
  expect(Object.getPrototypeOf(remaining)).toBe(Object.prototype);
  expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(sharedPrototype);
});
