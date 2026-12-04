import assert from "node:assert/strict";

import { describe, it } from "vite-plus/test";

import {
  FIELD_LIMITS,
  MAX_DETAILS_OVERHEAD_BYTES,
  MAX_LIST_LINES,
  MAX_SNAPSHOT_BYTES
} from "./limits.ts";
import {
  TASK_DETAILS_VERSION,
  type Task,
  type TaskMutationParams,
  type TodoState
} from "./model.ts";
import { applyTaskInput, emptyTodoState } from "./reducer.ts";
import { parseTodoStateSnapshot } from "./session-state.ts";

describe("todo reducer", () => {
  it("retains the complete snapshot when list content is bounded", () => {
    const omitted = 25;
    const taskCount = MAX_LIST_LINES + omitted;
    const state: TodoState = {
      tasks: Array.from({ length: taskCount }, (_, index) => ({
        id: index + 1,
        subject: `Todo ${index + 1}`,
        status: "pending" as const
      })),
      nextId: taskCount + 1
    };

    const listed = applyTaskInput(state, "list", {});
    assert.deepEqual(listed.details.tasks, state.tasks);
    assert.equal(listed.details.nextId, state.nextId);
    assert.equal(parseTodoStateSnapshot(listed.details)?.tasks.length, taskCount);
  });

  it("returns replayable snapshots for limit errors on a full state", () => {
    const tasks: Task[] = Array.from({ length: 128 }, (_, index) => ({
      id: index + 1,
      subject: "x",
      status: "pending",
      description: "d".repeat(FIELD_LIMITS.description.maximum)
    }));
    const padding = { padding: "" };
    const root = tasks[0];
    assert.ok(root);
    root.metadata = padding;
    padding.padding = "m".repeat(
      MAX_SNAPSHOT_BYTES - Buffer.byteLength(JSON.stringify({ tasks, nextId: 129 }))
    );
    const state = parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks, nextId: 129 });
    assert.ok(state);
    let nested: Record<string, unknown> = {};
    for (let level = 0; level < 10_000; level += 1) nested = { a: nested };

    for (const [result, error] of [
      [
        applyTaskInput(state, "update", { id: 1, metadata: { m: "m".repeat(1_000_000) } }),
        /metadata.*bytes/u
      ],
      [
        applyTaskInput(state, "update", { id: 1, metadata: nested }),
        /metadata exceeds maximum depth/u
      ],
      [
        applyTaskInput(state, "update", {
          id: 1,
          description: "\t".repeat(FIELD_LIMITS.description.maximum)
        }),
        /description.*characters/u
      ]
    ] as const) {
      assert.match(result.details.error ?? "", error);
      assert.deepEqual(result.state, state);
      assert.deepEqual(parseTodoStateSnapshot(result.details), state);
    }
  });

  it("returns replayable errors after a successful result fills the snapshot ceiling", () => {
    const tasks: Task[] = Array.from({ length: 128 }, (_, index) => ({
      id: index + 1,
      subject: "x",
      status: "pending",
      description: "d".repeat(FIELD_LIMITS.description.maximum)
    }));
    const metadata = { padding: "" };
    const root = tasks[0];
    assert.ok(root);
    root.metadata = metadata;
    const params = { subject: "x", parentId: 1 };
    const expected = {
      version: TASK_DETAILS_VERSION,
      tasks: [...tasks, { id: 129, subject: "x", status: "pending", parentId: 1 }],
      nextId: 130
    };
    metadata.padding = "m".repeat(MAX_SNAPSHOT_BYTES - Buffer.byteLength(JSON.stringify(expected)));
    const initial = parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks, nextId: 129 });
    assert.ok(initial);
    const created = applyTaskInput(initial, "create", params);
    assert.equal(created.details.error, undefined);
    assert.equal(Buffer.byteLength(JSON.stringify(created.details)), MAX_SNAPSHOT_BYTES);
    const state = parseTodoStateSnapshot(created.details);
    assert.ok(state);
    assert.equal(state.tasks.at(-1)?.parentId, 1);

    const missing = applyTaskInput(state, "update", { id: 99_999, status: "completed" });
    assert.match(missing.details.error ?? "", /#99999/u);
    const oversized = applyTaskInput(state, "create", {
      subject: "Too large",
      description: "d".repeat(FIELD_LIMITS.description.maximum)
    });
    assert.match(oversized.details.error ?? "", /snapshot.*bytes/u);

    for (const result of [missing, oversized, applyTaskInput(state, "list", {})]) {
      assert.deepEqual(result.state, state);
      assert.equal(result.details.version, TASK_DETAILS_VERSION);
      assert.deepEqual(parseTodoStateSnapshot(result.details), state);
      assert.ok(
        Buffer.byteLength(JSON.stringify(result.details)) <=
          MAX_SNAPSHOT_BYTES + MAX_DETAILS_OVERHEAD_BYTES
      );
    }
  });

  it("stores a __proto__ metadata key as an own property and removes it with null", () => {
    const sharedPrototype = Object.getOwnPropertyDescriptors(Object.prototype);
    let state = applyTaskInput(emptyTodoState(), "create", {
      subject: "Task",
      metadata: { kept: 1 }
    }).state;
    const updated = applyTaskInput(state, "update", {
      id: 1,
      metadata: JSON.parse('{"__proto__": {"polluted": true}}')
    });
    assert.equal(updated.details.error, undefined);
    state = updated.state;
    const metadata = state.tasks[0]?.metadata;
    assert.ok(metadata);
    assert.ok(Object.hasOwn(metadata, "__proto__"));
    assert.deepEqual(Object.getOwnPropertyDescriptor(metadata, "__proto__")?.value, {
      polluted: true
    });
    assert.equal(Object.getPrototypeOf(metadata), Object.prototype);
    assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype), sharedPrototype);

    const removed = applyTaskInput(state, "update", {
      id: 1,
      metadata: JSON.parse('{"__proto__": null}')
    });
    assert.equal(removed.details.error, undefined);
    const remaining = removed.state.tasks[0]?.metadata;
    assert.ok(remaining);
    assert.equal(Object.hasOwn(remaining, "__proto__"), false);
    assert.deepEqual(Object.keys(remaining), ["kept"]);
    assert.equal(Object.getPrototypeOf(remaining), Object.prototype);
    assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype), sharedPrototype);
  });

  it("rejects invalid parents atomically on creation", () => {
    let state = emptyTodoState();
    state = applyTaskInput(state, "create", { subject: "Pending parent" }).state;
    state = applyTaskInput(state, "create", { subject: "Active parent" }).state;
    state = applyTaskInput(state, "update", { id: 2, status: "in_progress" }).state;
    state = applyTaskInput(state, "create", { subject: "Completed parent" }).state;
    state = applyTaskInput(state, "update", { id: 3, status: "completed" }).state;

    const pendingChild = applyTaskInput(state, "create", { subject: "Pending child", parentId: 1 });
    state = pendingChild.state;
    state = applyTaskInput(state, "create", { subject: "Active child", parentId: 2 }).state;
    state = applyTaskInput(state, "create", { subject: "Completed child", parentId: 3 }).state;
    state = applyTaskInput(state, "create", { subject: "Explicit root", parentId: null }).state;

    const deletedParent = applyTaskInput(state, "delete", { id: 7 }).state;

    for (const [parentId, diagnostic] of [
      [0, /parentId.*invalid/u],
      [1.5, /parentId.*invalid/u],
      [7, /#7.*deleted/u],
      [8, /#8.*itself/u],
      [99, /parentId.*#99/u]
    ] as const) {
      const rejected = applyTaskInput(deletedParent, "create", { subject: "Rejected", parentId });
      assert.match(rejected.details.error ?? "", diagnostic);
      assert.deepEqual(rejected.state, deletedParent);
      assert.deepEqual(rejected.details.tasks, deletedParent.tasks);
    }
  });

  it("rejects invalid reparenting atomically", () => {
    let state = emptyTodoState();
    state = applyTaskInput(state, "create", { subject: "Root one" }).state;
    state = applyTaskInput(state, "create", { subject: "Root two" }).state;
    state = applyTaskInput(state, "create", { subject: "Child one", parentId: 1 }).state;
    state = applyTaskInput(state, "create", { subject: "Child two", parentId: 1 }).state;
    state = applyTaskInput(state, "create", { subject: "Grandchild", parentId: 3 }).state;

    const deletedDestination = applyTaskInput(state, "delete", { id: 4 }).state;

    for (const [parentId, diagnostic] of [
      [0, /parentId.*invalid/u],
      [1.5, /parentId.*invalid/u],
      [3, /#3.*itself/u],
      [4, /#4.*deleted/u],
      [99, /parentId.*#99/u]
    ] as const) {
      const rejected = applyTaskInput(deletedDestination, "update", { id: 3, parentId });
      assert.match(rejected.details.error ?? "", diagnostic);
      assert.deepEqual(rejected.state, deletedDestination);
    }
  });

  it("rejects hierarchy cycles and depth overflow atomically at level eight", () => {
    let chain = emptyTodoState();

    for (let id = 1; id <= 8; id += 1) {
      const params: TaskMutationParams = { subject: `Level ${id}` };
      if (id > 1) params.parentId = id - 1;
      chain = applyTaskInput(chain, "create", params).state;
    }

    const tooDeepCreate = applyTaskInput(chain, "create", { subject: "Level 9", parentId: 8 });
    assert.match(tooDeepCreate.details.error ?? "", /parentId.*depth/u);
    assert.deepEqual(tooDeepCreate.state, chain);

    const cycle = applyTaskInput(chain, "update", { id: 1, parentId: 8, subject: "Not applied" });
    assert.match(cycle.details.error ?? "", /parentId.*cycle/u);
    assert.deepEqual(cycle.state, chain);
    assert.deepEqual(cycle.details.tasks, chain.tasks);

    let movable = emptyTodoState();

    for (let id = 1; id <= 7; id += 1) {
      const params: TaskMutationParams = { subject: `Destination ${id}` };
      if (id > 1) params.parentId = id - 1;
      movable = applyTaskInput(movable, "create", params).state;
    }

    movable = applyTaskInput(movable, "create", { subject: "Subtree root" }).state;
    movable = applyTaskInput(movable, "create", { subject: "Subtree child", parentId: 8 }).state;
    const tooDeepMove = applyTaskInput(movable, "update", { id: 8, parentId: 7 });
    assert.match(tooDeepMove.details.error ?? "", /parentId.*depth/u);
    assert.deepEqual(tooDeepMove.state, movable);
  });

  it("rejects both tombstone paths atomically for live descendants", () => {
    let state = emptyTodoState();
    state = applyTaskInput(state, "create", { subject: "Root" }).state;
    state = applyTaskInput(state, "create", { subject: "Child", parentId: 1 }).state;
    state = applyTaskInput(state, "create", { subject: "Grandchild", parentId: 2 }).state;

    for (const rejected of [
      applyTaskInput(state, "delete", { id: 1 }),
      applyTaskInput(state, "update", { id: 1, status: "deleted" })
    ]) {
      assert.match(rejected.details.error ?? "", /#1.*descendant.*#2/u);
      assert.deepEqual(rejected.state, state);
      assert.deepEqual(rejected.details.tasks, state.tasks);
    }
  });
});
