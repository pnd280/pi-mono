import assert from "node:assert/strict";

import type { JsonObject } from "@earendil-works/pi-ai";
import { describe, it } from "vite-plus/test";

import {
  FIELD_LIMITS,
  MAX_DETAILS_OVERHEAD_BYTES,
  MAX_METADATA_BYTES,
  MAX_METADATA_DEPTH,
  MAX_SNAPSHOT_BYTES,
  MAX_TASKS
} from "./limits.ts";
import { TASK_DETAILS_VERSION, type Task } from "./model.ts";
import { emptyTodoState } from "./reducer.ts";
import { parseTodoStateSnapshot, todoStateFromBranch } from "./session-state.ts";

function todoResultEntry<Details>(details: Details, isError = false) {
  return { type: "message", message: { role: "toolResult", toolName: "todo", details, isError } };
}

function snapshot<Tasks, NextId>(tasks: Tasks, nextId: NextId) {
  return { version: TASK_DETAILS_VERSION, tasks, nextId };
}

function parse<Tasks, NextId>(tasks: Tasks, nextId: NextId) {
  return parseTodoStateSnapshot(snapshot(tasks, nextId));
}

function todo(id: number, fields: Partial<Task> = {}): Task {
  return { id, subject: `Todo ${id}`, status: "pending", ...fields };
}

function blockerChain(count: number): Task[] {
  return Array.from({ length: count }, (_, index) =>
    todo(index + 1, index + 1 < count ? { blockedBy: [index + 2] } : {})
  );
}

function nested(levels: number): JsonObject {
  let value: JsonObject = {};
  for (let level = 0; level < levels; level += 1) value = { a: value };

  return value;
}

describe("todo session state", () => {
  it("restores the latest valid todo tool snapshot from a branch", () => {
    const first = snapshot([todo(1)], 2);

    const restored = todoStateFromBranch([
      todoResultEntry(first),
      todoResultEntry(snapshot([], 1)),
      { type: "message", message: { role: "toolResult", toolName: "bash", details: first } }
    ]);

    assert.deepEqual(restored, emptyTodoState());
  });

  it("ignores snapshots in any format other than version 2", () => {
    const value = { tasks: [todo(1)], nextId: 2 };

    assert.equal(parseTodoStateSnapshot(value), undefined);
    assert.equal(parseTodoStateSnapshot({ ...value, version: 1 }), undefined);
    assert.equal(
      parseTodoStateSnapshot({ ...value, version: TASK_DETAILS_VERSION + 1 }),
      undefined
    );
  });

  it("restores valid version 2 forests without changing source sibling order", () => {
    const tasks = [
      todo(3, { parentId: 1 }),
      todo(1, { status: "completed", owner: "planner" }),
      todo(2, { status: "deleted", parentId: 1 }),
      todo(4, { status: "deleted", parentId: 2 })
    ];

    assert.deepEqual(parse(tasks, 5), { tasks, nextId: 5 });
  });

  it("rejects invalid, corrupt, or over-limit version 2 snapshots and falls back atomically", () => {
    const tab = "\t".repeat(FIELD_LIMITS.description.maximum / 2);
    const invalid: [unknown, unknown][] = [
      [[todo(1, { parentId: 99 })], 2],
      [[todo(1, { parentId: 1 })], 2],
      [[todo(1, { parentId: 2 }), todo(2, { parentId: 1 })], 3],
      [
        Array.from({ length: 9 }, (_, index) => todo(index + 1, index ? { parentId: index } : {})),
        10
      ],
      [[todo(1, { status: "deleted" }), todo(2, { parentId: 1 })], 3],
      [[todo(1), todo(1)], 2],
      [[todo(2)], 2],
      [[todo(1, { blockedBy: [99] })], 2],
      [[todo(1, { blockedBy: [1] })], 2],
      [[todo(1, { blockedBy: [2] }), todo(2, { blockedBy: [1] })], 3],
      [[], "1"],
      [[], 1.5],
      [[], Number.MAX_SAFE_INTEGER + 1],
      [[todo(Number.MAX_SAFE_INTEGER + 1)], 2],
      [[{ id: 1, subject: "Missing status" }], 2],
      [[todo(-1)], 2],
      [[{ ...todo(1), blockedBy: [1.5] }], 2],
      [[todo(1, { description: `${tab}\t` })], 2],
      [[todo(1, { subject: "s".repeat(FIELD_LIMITS.subject.maximum + 1) })], 2],
      [
        [
          todo(1, { blockedBy: Array<number>(FIELD_LIMITS.blockedBy.maximum + 1).fill(2) }),
          todo(2)
        ],
        3
      ],
      [[todo(1, { metadata: { value: "m".repeat(MAX_METADATA_BYTES) } })], 2],
      [[todo(1, { metadata: nested(10_000) })], 2],
      [blockerChain(MAX_TASKS + 1), MAX_TASKS + 2]
    ];

    const valid = snapshot([todo(1), todo(2, { parentId: 1 })], 3);

    for (const pair of invalid) {
      assert.equal(parse(...pair), undefined);
      const branch = [valid, snapshot(...pair)].map((details) => todoResultEntry(details));
      assert.deepEqual(todoStateFromBranch(branch), { tasks: valid.tasks, nextId: valid.nextId });
    }
  });

  it("accepts snapshots at the field, metadata-depth, and todo-count limits", () => {
    const restored = parse(
      [todo(1, { description: "\t".repeat(FIELD_LIMITS.description.maximum / 2) })],
      2
    );
    assert.equal(restored?.tasks[0]?.description, " ".repeat(FIELD_LIMITS.description.maximum));
    const deepestTask = todo(1, { metadata: nested(MAX_METADATA_DEPTH - 1) });
    assert.deepEqual(parse([deepestTask], 2), { tasks: [deepestTask], nextId: 2 });
    assert.equal(parse(blockerChain(MAX_TASKS), MAX_TASKS + 1)?.tasks.length, MAX_TASKS);
  });

  it("keeps todo capacity separate from result overhead", () => {
    const metadata = { padding: "" };
    const tasks: Task[] = Array.from({ length: 128 }, (_, index) =>
      todo(index + 1, { subject: "x", description: "d".repeat(FIELD_LIMITS.description.maximum) })
    );
    const first = tasks[0];
    assert.ok(first);
    first.metadata = metadata;
    const state = { tasks, nextId: 129 };
    metadata.padding = "m".repeat(MAX_SNAPSHOT_BYTES - Buffer.byteLength(JSON.stringify(state)));
    const details = { version: TASK_DETAILS_VERSION, action: "list", params: {}, ...state };
    assert.deepEqual(parseTodoStateSnapshot(details), state);
    assert.equal(
      parseTodoStateSnapshot({ ...details, unknown: "x".repeat(MAX_DETAILS_OVERHEAD_BYTES) }),
      undefined
    );
    metadata.padding += "m";
    assert.equal(parseTodoStateSnapshot(details), undefined);

    const protoKey: unknown = JSON.parse(
      `{"version":${TASK_DETAILS_VERSION},"tasks":[],"nextId":1,"__proto__":"${"x".repeat(MAX_SNAPSHOT_BYTES + MAX_DETAILS_OVERHEAD_BYTES)}"}`
    );
    assert.equal(parseTodoStateSnapshot(protoKey), undefined);

    const unsanitized = Array.from({ length: 40 }, (_, index) =>
      todo(index + 1, {
        subject: "x",
        description: "a\u0001".repeat(FIELD_LIMITS.description.maximum / 2)
      })
    );
    assert.ok(
      Buffer.byteLength(JSON.stringify({ tasks: unsanitized, nextId: 41 })) > MAX_SNAPSHOT_BYTES
    );
    assert.equal(parse(unsanitized, 41), undefined);
  });

  it("restores domain-error snapshots and falls back from malformed and host-error entries", () => {
    const domainError = { ...snapshot([todo(1)], 2), error: "#99 not found" };
    assert.deepEqual(todoStateFromBranch([todoResultEntry(domainError)]), {
      tasks: [todo(1)],
      nextId: 2
    });

    assert.deepEqual(
      todoStateFromBranch([
        todoResultEntry(snapshot([todo(1)], 2)),
        todoResultEntry(snapshot([], 1), true),
        todoResultEntry(snapshot("bad", 1)),
        todoResultEntry(snapshot([todo(1, { subject: " " })], 2)),
        { type: "message" as const, message: null }
      ]),
      { tasks: [todo(1)], nextId: 2 }
    );
  });
});
