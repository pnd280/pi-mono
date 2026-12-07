import assert from "node:assert/strict";

import { describe, it } from "vite-plus/test";

import {
  FIELD_LIMITS,
  MAX_DETAILS_OVERHEAD_BYTES,
  MAX_LIST_LINES,
  MAX_METADATA_DEPTH,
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

function fullTasks(metadata: { padding: string }): Task[] {
  return Array.from({ length: 128 }, (_, index) => ({
    id: index + 1,
    subject: "x",
    status: "pending",
    description: "d".repeat(FIELD_LIMITS.description.maximum),
    ...(index === 0 ? { metadata } : {})
  }));
}

function nested(depth: number) {
  let value: Record<string, unknown> = {};
  for (let level = 0; level < depth; level += 1) value = { a: value };

  return value;
}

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
    const padding = { padding: "" };
    const tasks = fullTasks(padding);
    padding.padding = "m".repeat(
      MAX_SNAPSHOT_BYTES - Buffer.byteLength(JSON.stringify({ tasks, nextId: 129 }))
    );
    const state = parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks, nextId: 129 });
    assert.ok(state);

    for (const [result, error] of [
      [
        applyTaskInput(state, "update", { id: 1, metadata: { m: "m".repeat(1_000_000) } }),
        /metadata.*bytes/u
      ],
      ...[MAX_METADATA_DEPTH, 10_000].map(
        (depth) =>
          [
            applyTaskInput(state, "update", { id: 1, metadata: nested(depth) }),
            /metadata exceeds maximum depth/u
          ] as const
      ),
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
    const metadata = { padding: "" };
    const tasks = fullTasks(metadata);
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

  it("rejects invalid hierarchy changes atomically", () => {
    const task = (id: number, parentId?: number, status: Task["status"] = "pending"): Task => ({
      id,
      subject: `Todo ${id}`,
      status,
      ...(parentId === undefined ? {} : { parentId })
    });
    const tree: TodoState = {
      tasks: [task(1), task(2, 1), task(3, 2), task(4, undefined, "deleted")],
      nextId: 5
    };
    const deep: TodoState = {
      tasks: [
        ...Array.from({ length: 8 }, (_, index) => task(index + 1, index || undefined)),
        task(9),
        task(10, 9)
      ],
      nextId: 11
    };
    const depth = "parentId would exceed maximum todo depth of 8";
    const cases: [TodoState, "create" | "update" | "delete", TaskMutationParams, string][] = [
      [tree, "update", { id: 2, parentId: 2 }, "cannot parent #2 on itself"],
      [tree, "update", { id: 2, parentId: 4 }, "parentId: #4 is deleted"],
      [tree, "update", { id: 2, parentId: 99 }, "parentId: #99 not found"],
      [tree, "update", { id: 1, parentId: 3, subject: "No" }, "parentId would create a cycle"],
      [tree, "delete", { id: 1 }, "#1 has non-deleted descendant #2"],
      [tree, "update", { id: 1, status: "deleted" }, "#1 has non-deleted descendant #2"],
      [deep, "create", { subject: "Level 9", parentId: 8 }, depth],
      [deep, "update", { id: 9, parentId: 7 }, depth]
    ];

    for (const [state, action, params, error] of cases) {
      const rejected = applyTaskInput(state, action, params);
      assert.equal(rejected.details.error, error);
      assert.deepEqual(rejected.state, state);
      assert.deepEqual(rejected.details.tasks, state.tasks);
    }
  });
});
