import assert from "node:assert/strict";

import { describe, it } from "vite-plus/test";

import {
  FIELD_LIMITS,
  MAX_DETAILS_OVERHEAD_BYTES,
  MAX_METADATA_BYTES,
  MAX_METADATA_DEPTH,
  MAX_SNAPSHOT_BYTES,
  MAX_TASKS
} from "./limits.ts";
import { TASK_DETAILS_VERSION, type Task, type TaskDetails } from "./model.ts";
import { emptyTodoState } from "./reducer.ts";
import { parseTodoStateSnapshot, todoStateFromBranch } from "./session-state.ts";

function todoResultEntry<Details>(details: Details, isError = false) {
  return {
    type: "message",
    message: {
      role: "toolResult",
      toolName: "todo",
      details,
      isError
    }
  };
}

describe("todo session state", () => {
  it("restores the latest valid todo tool snapshot from a branch", () => {
    const first: TaskDetails = {
      version: TASK_DETAILS_VERSION,
      tasks: [{ id: 1, subject: "First", status: "pending" }],
      nextId: 2
    };
    const latest: TaskDetails = {
      version: TASK_DETAILS_VERSION,
      tasks: [],
      nextId: 1
    };

    const restored = todoStateFromBranch([
      todoResultEntry(first),
      todoResultEntry(latest),
      { type: "message", message: { role: "toolResult", toolName: "bash", details: first } }
    ]);

    assert.deepEqual(restored, emptyTodoState());
  });

  it("ignores snapshots in any format other than version 2", () => {
    const snapshot = { tasks: [{ id: 1, subject: "Todo", status: "pending" }], nextId: 2 };

    assert.equal(parseTodoStateSnapshot(snapshot), undefined);
    assert.equal(parseTodoStateSnapshot({ ...snapshot, version: 1 }), undefined);
    assert.equal(
      parseTodoStateSnapshot({ ...snapshot, version: TASK_DETAILS_VERSION + 1 }),
      undefined
    );
  });

  it("restores valid version 2 forests without changing source sibling order", () => {
    const tasks = [
      { id: 3, subject: "First child by source order", status: "pending", parentId: 1 },
      { id: 1, subject: "Root", status: "completed", owner: "planner" },
      { id: 2, subject: "Second child by source order", status: "deleted", parentId: 1 },
      { id: 4, subject: "Deleted grandchild", status: "deleted", parentId: 2 }
    ] satisfies Task[];

    assert.deepEqual(parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks, nextId: 5 }), {
      tasks,
      nextId: 5
    });
  });

  it("rejects invalid version 2 forests and falls back atomically", () => {
    const versionTwo = (tasks: Task[]) => ({
      version: TASK_DETAILS_VERSION,
      tasks,
      nextId: Math.max(0, ...tasks.map((task) => task.id)) + 1
    });
    const invalidForests = [
      versionTwo([{ id: 1, subject: "Missing parent", status: "pending", parentId: 99 }]),
      versionTwo([{ id: 1, subject: "Self parent", status: "pending", parentId: 1 }]),
      versionTwo([
        { id: 1, subject: "Cycle one", status: "pending", parentId: 2 },
        { id: 2, subject: "Cycle two", status: "pending", parentId: 1 }
      ]),
      versionTwo(
        Array.from({ length: 9 }, (_, index): Task => {
          const task: Task = {
            id: index + 1,
            subject: `Level ${index + 1}`,
            status: "pending"
          };
          if (index > 0) task.parentId = index;

          return task;
        })
      ),
      versionTwo([
        { id: 1, subject: "Deleted ancestor", status: "deleted" },
        { id: 2, subject: "Live child", status: "pending", parentId: 1 }
      ])
    ];

    for (const snapshot of invalidForests) {
      assert.equal(parseTodoStateSnapshot(snapshot), undefined);
    }

    const valid = versionTwo([
      { id: 1, subject: "Valid root", status: "pending" },
      { id: 2, subject: "Valid child", status: "pending", parentId: 1 }
    ]);
    assert.deepEqual(
      todoStateFromBranch([todoResultEntry(valid), todoResultEntry(invalidForests.at(-1))]),
      { tasks: valid.tasks, nextId: valid.nextId }
    );
  });

  it("enforces field limits after expanding description tabs", () => {
    const task: Task = {
      id: 1,
      subject: "Tab-indented description",
      description: "\t".repeat(FIELD_LIMITS.description.maximum / 2),
      status: "pending"
    };
    const snapshot = { version: TASK_DETAILS_VERSION, tasks: [task], nextId: 2 };
    const restored = parseTodoStateSnapshot(snapshot);
    assert.ok(restored);
    assert.equal(restored.tasks[0]?.description, " ".repeat(FIELD_LIMITS.description.maximum));

    const oversized = {
      ...snapshot,
      tasks: [{ ...task, description: `${task.description}\t` }]
    };
    assert.equal(parseTodoStateSnapshot(oversized), undefined);
    assert.deepEqual(
      todoStateFromBranch([todoResultEntry(snapshot), todoResultEntry(oversized)]),
      restored
    );
  });

  it("rejects semantically corrupt todo graphs and colliding next ids", () => {
    const task = (id: number, blockedBy?: number[]): Task => {
      const candidate: Task = { id, subject: `Todo ${id}`, status: "pending" };
      if (blockedBy !== undefined) candidate.blockedBy = blockedBy;

      return candidate;
    };

    const parse = (tasks: Task[], nextId: number) =>
      parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks, nextId });

    assert.equal(parse([task(1), task(1)], 2), undefined);
    assert.equal(parse([task(2)], 2), undefined);
    assert.equal(parse([task(1, [99])], 2), undefined);
    assert.equal(parse([task(1, [1])], 2), undefined);
    assert.equal(parse([task(1, [2]), task(2, [1])], 3), undefined);
  });

  it("accepts snapshots at the todo-count limit and rejects larger ones", () => {
    const snapshot = (taskCount: number) => ({
      version: TASK_DETAILS_VERSION,
      tasks: Array.from({ length: taskCount }, (_, index): Task => {
        const id = index + 1;
        const task: Task = { id, subject: `Todo ${id}`, status: "pending" };
        if (id < taskCount) task.blockedBy = [id + 1];

        return task;
      }),
      nextId: taskCount + 1
    });

    assert.equal(parseTodoStateSnapshot(snapshot(MAX_TASKS))?.tasks.length, MAX_TASKS);
    assert.equal(parseTodoStateSnapshot(snapshot(MAX_TASKS + 1)), undefined);
  });

  it("rejects replay snapshots whose fields, dependencies, or metadata exceed limits", () => {
    const task = { id: 1, subject: "Todo", status: "pending" };
    assert.equal(
      parseTodoStateSnapshot({
        version: TASK_DETAILS_VERSION,
        tasks: [{ ...task, subject: "s".repeat(FIELD_LIMITS.subject.maximum + 1) }],
        nextId: 2
      }),
      undefined
    );
    assert.equal(
      parseTodoStateSnapshot({
        version: TASK_DETAILS_VERSION,
        tasks: [
          {
            ...task,
            blockedBy: Array.from({ length: FIELD_LIMITS.blockedBy.maximum + 1 }, () => 2)
          },
          { id: 2, subject: "Dependency", status: "pending" }
        ],
        nextId: 3
      }),
      undefined
    );
    assert.equal(
      parseTodoStateSnapshot({
        version: TASK_DETAILS_VERSION,
        tasks: [{ ...task, metadata: { value: "m".repeat(MAX_METADATA_BYTES) } }],
        nextId: 2
      }),
      undefined
    );

    let deepest: Record<string, unknown> = {};
    for (let level = 1; level < MAX_METADATA_DEPTH; level += 1) deepest = { a: deepest };
    const deepestTask = { ...task, metadata: deepest };
    assert.deepEqual(
      parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks: [deepestTask], nextId: 2 }),
      { tasks: [deepestTask], nextId: 2 }
    );

    const valid = { version: TASK_DETAILS_VERSION, tasks: [task], nextId: 2 };
    const tooDeep = [1_500, 10_000].map((levels) => {
      let nested: Record<string, unknown> = {};
      for (let level = 0; level < levels; level += 1) nested = { a: nested };

      return todoResultEntry({ ...valid, tasks: [{ ...task, metadata: nested }] });
    });
    assert.deepEqual(todoStateFromBranch([todoResultEntry(valid), ...tooDeep]), {
      tasks: [task],
      nextId: 2
    });
  });

  it("keeps todo capacity separate from result overhead", () => {
    const metadata = { padding: "" };
    const tasks: Task[] = Array.from({ length: 128 }, (_, index) => ({
      id: index + 1,
      subject: "x",
      status: "pending",
      description: "d".repeat(FIELD_LIMITS.description.maximum)
    }));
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

    const unsanitized = {
      tasks: Array.from({ length: 40 }, (_, index): Task => ({
        id: index + 1,
        subject: "x",
        status: "pending",
        description: "a\u0001".repeat(FIELD_LIMITS.description.maximum / 2)
      })),
      nextId: 41
    };
    assert.ok(Buffer.byteLength(JSON.stringify(unsanitized)) > MAX_SNAPSHOT_BYTES);
    assert.equal(
      parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, ...unsanitized }),
      undefined
    );
  });

  it("restores current domain-error detail snapshots", () => {
    const tasks = [{ id: 1, subject: "Domain snapshot", status: "pending" }];
    const domainError = {
      version: TASK_DETAILS_VERSION,
      error: "#99 not found",
      tasks,
      nextId: 2
    };

    assert.deepEqual(todoStateFromBranch([todoResultEntry(domainError)]), {
      tasks,
      nextId: 2
    });
  });

  it("falls back from malformed and host-error latest entries", () => {
    const version = TASK_DETAILS_VERSION;
    const valid = {
      version,
      tasks: [{ id: 1, subject: "Fallback", status: "pending" }],
      nextId: 2
    };

    assert.deepEqual(
      todoStateFromBranch([
        todoResultEntry(valid),
        todoResultEntry({ version, tasks: [], nextId: 1 }, true),
        todoResultEntry({ version, tasks: "bad", nextId: 1 }),
        todoResultEntry({
          version,
          tasks: [{ id: 1, subject: " ", status: "pending" }],
          nextId: 2
        }),
        { type: "message" as const, message: null }
      ]),
      {
        tasks: [{ id: 1, subject: "Fallback", status: "pending" }],
        nextId: 2
      }
    );
  });

  it("ignores malformed snapshots", () => {
    const parse = <Tasks, NextId>(tasks: Tasks, nextId: NextId) =>
      parseTodoStateSnapshot({ version: TASK_DETAILS_VERSION, tasks, nextId });

    assert.equal(parse([], "1"), undefined);
    assert.equal(parse([], 1.5), undefined);
    assert.equal(parse([], Number.MAX_SAFE_INTEGER + 1), undefined);
    assert.equal(
      parse([{ id: Number.MAX_SAFE_INTEGER + 1, subject: "Unsafe id", status: "pending" }], 2),
      undefined
    );
    assert.equal(parse([{ id: 1, subject: "Missing status" }], 2), undefined);
    assert.equal(parse([{ id: -1, subject: "Bad id", status: "pending" }], 2), undefined);
    assert.equal(
      parse([{ id: 1, subject: "Bad dependency", status: "pending", blockedBy: [1.5] }], 2),
      undefined
    );
  });
});
