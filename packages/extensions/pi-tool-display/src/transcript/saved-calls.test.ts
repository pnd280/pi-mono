import { fauxToolCall, type JsonObject, type JsonValue } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { nativeAdapter } from "../adapters/index.ts";
import {
  isCancelled,
  type DisplayCall,
  type DisplayFact,
  type OperationFact,
  type Outcome
} from "../contracts.ts";
import { parseRetainedPatch } from "../diff.ts";
import { assistantMessage } from "../test-fixture.ts";
import { TranscriptMessages } from "./messages.ts";
import { CALL_TYPE } from "./metadata.ts";
import { DisplaySession } from "./session.ts";

type Options = Partial<Pick<ConstructorParameters<typeof DisplaySession>[0], "append" | "warn">>;

function displaySession(history: SessionManager, options: Options = {}): DisplaySession {
  const session = new DisplaySession({
    runtime: "saved-calls",
    cwd: "/tmp",
    history,
    tools: () => ({ adapter: nativeAdapter, args: (_name, args) => args }),
    expanded: () => false,
    warn() {},
    ...options
  });
  onTestFinished(() => session.dispose());

  return session;
}

const operation = (fact: Omit<OperationFact, "kind">): OperationFact => ({
  kind: "operation",
  ...fact
});

type LiveCall = {
  id: string;
  name: string;
  args: JsonObject;
  facts: readonly DisplayFact[];
  outcome: Outcome;
  details?: JsonValue;
  durationMs?: number | undefined;
};

function runLive(input: LiveCall, options: Options = {}) {
  const { id, name, args, outcome, durationMs } = input;
  const history = SessionManager.inMemory("/tmp");
  const session = displaySession(history, {
    append: history.appendCustomEntry.bind(history),
    ...options
  });
  const result = {
    content: [{ type: "text" as const, text: "published body" }],
    details: input.details
  };
  const assistant = history.appendMessage(assistantMessage([fauxToolCall(name, args, { id })], 1));
  session.message(
    { kind: "assistant", source: {}, timestamp: 1, calls: [{ index: 0, id, name, args }] },
    "live"
  );
  const sink = session.beginObservation(id, nativeAdapter(name)!.id)!;
  for (const fact of input.facts) sink.fact(fact);
  session.result(id, result, { outcome, durationMs });
  const message = {
    role: "toolResult" as const,
    toolCallId: id,
    toolName: name,
    content: result.content,
    ...(input.details === undefined ? {} : { details: input.details }),
    ...(durationMs === undefined ? {} : { durationMs }),
    isError: outcome !== "success",
    timestamp: 1
  };
  session.message(new TranscriptMessages().read(message), "live");
  history.appendMessage(message);
  const call = session.coordinator.byId(id)!;
  session.dispose();
  const records = history
    .getBranch()
    .flatMap((entry) =>
      entry.type === "custom" && entry.customType === CALL_TYPE ? [entry.data] : []
    );

  return { history, call, records, entry: assistant };
}

function replay(history: SessionManager, id: string): DisplayCall {
  const session = displaySession(history);
  const messages = new TranscriptMessages();
  for (const entry of history.getBranch())
    if (entry.type === "message") session.message(messages.read(entry.message), "historical");

  return session.coordinator.byId(id)!;
}

it.each([
  {
    case: "success",
    facts: [operation({ outcome: "success", exitCode: 0 })],
    outcome: "success",
    saved: { operation: true }
  },
  {
    case: "a timeout",
    facts: [operation({ outcome: "failure", timedOut: true })],
    outcome: "failure",
    saved: { operation: true, timedOut: true }
  },
  {
    case: "a process without an exit code",
    facts: [operation({ outcome: "unavailable", exitCode: null })],
    outcome: "failure",
    saved: { operation: true, exitCode: null }
  },
  {
    case: "an operation failure that Pi reported as success",
    facts: [operation({ outcome: "failure" })],
    outcome: "success",
    saved: { operation: true, outcome: "failure" }
  },
  {
    case: "an operation cancellation",
    facts: [operation({ outcome: "cancelled" })],
    outcome: "failure",
    saved: { cancelled: true, operation: true }
  },
  {
    case: "a host cancellation after an operation failure without an exit code",
    facts: [operation({ outcome: "failure" })],
    outcome: "cancelled",
    saved: { cancelled: true, operation: true, outcome: "failure" }
  },
  {
    case: "a host cancellation before the tool ran",
    facts: [],
    outcome: "cancelled",
    saved: { cancelled: true },
    durationMs: undefined
  },
  {
    case: "an edit that failed before writing",
    name: "edit",
    facts: [],
    outcome: "failure",
    saved: undefined
  },
  {
    case: "a write applied although Pi reported failure",
    name: "write",
    facts: [
      { kind: "change", change: "creation", unavailable: "binary" },
      operation({ outcome: "success" })
    ],
    outcome: "failure",
    saved: {
      operation: true,
      applied: true,
      change: { kind: "creation", unavailable: "binary" }
    }
  }
] as const)(
  "saves only facts that Pi's entries lack, and replay shows the live card: $case",
  ({ name = "bash", facts, outcome, saved, ...input }) => {
    const args = name === "bash" ? { command: "run" } : { path: "a.bin", content: "x" };
    const durationMs = "durationMs" in input ? input.durationMs : 5;
    const live = runLive({ id: "call", name, args, facts, outcome, durationMs });
    const shown = (call: DisplayCall) => ({
      operation: call.operation,
      change: call.change,
      cancelled: isCancelled(call)
    });
    expect(live.records).toEqual(
      saved ? [{ entry: live.entry, toolCallId: "call", ...saved }] : []
    );
    const call = replay(live.history, "call");
    expect(shown(call)).toEqual(shown(live.call));
    expect(call.durationMs).toBe(durationMs);
  }
);

const creationHeaders = "--- /tmp/new.ts\n+++ /tmp/new.ts\n";

it.each([
  {
    case: "content reproduces the observed patch",
    observed: `${creationHeaders}@@ -0,0 +1,1 @@\n+line\n`,
    saved: { kind: "creation" }
  },
  {
    case: "the file holds other bytes",
    observed: "@@ -0,0 +1,1 @@\n+other\n",
    saved: { kind: "creation", patch: "@@ -0,0 +1,1 @@\n+other\n" }
  }
] as const)(
  "saves a write creation patch only when content cannot reproduce it, and replays the observed diff: $case",
  ({ observed, saved }) => {
    const live = runLive({
      id: "write",
      name: "write",
      args: { path: "new.ts", content: "line\n" },
      facts: [{ kind: "change", change: "creation", patch: observed }],
      outcome: "success"
    });
    expect(live.records).toEqual([{ entry: live.entry, toolCallId: "write", change: saved }]);
    const { change } = replay(live.history, "write");
    expect(change).toMatchObject({ kind: "change", change: "creation" });
    expect(parseRetainedPatch(change?.patch ?? "")?.hunks).toEqual(
      parseRetainedPatch(observed)?.hunks
    );
  }
);

const piPatch = "--- a.ts\n+++ a.ts\n@@ -1,1 +1,1 @@\n-before\n+after\n";

it.each([
  { case: "an error result", outcome: "failure" },
  { case: "a result without details.patch", outcome: "success", details: {} },
  {
    case: "a result with invalid details.patch",
    outcome: "success",
    details: { patch: "not a unified patch" }
  },
  {
    case: "different hunks",
    outcome: "success",
    observed: "@@ -1,1 +1,1 @@\n-before\n+other\n"
  }
] as const)(
  "persists the observed edit change when the result cannot replace it: $case",
  ({ outcome, observed = piPatch, ...input }) => {
    const live = runLive({
      id: "edit",
      name: "edit",
      args: {},
      facts: [{ kind: "change", change: "modification", patch: observed }],
      outcome,
      details: "details" in input ? input.details : { patch: piPatch }
    });
    expect(live.records).toEqual([
      { entry: live.entry, toolCallId: "edit", change: { kind: "modification", patch: observed } }
    ]);
  }
);

it("warns when call entries exceed the size limit, keeping the live facts", () => {
  const warn = vi.fn();
  const fact: DisplayFact = {
    kind: "change",
    change: "creation",
    patch: `@@ -0,0 +1,1 @@\n+${'"'.repeat(100_000)}\n`
  };
  const live = runLive(
    {
      id: "write",
      name: "write",
      args: { path: "new.ts", content: "x" },
      facts: [fact],
      outcome: "success"
    },
    { warn }
  );
  expect(live.call.change).toEqual(fact);
  expect(live.records).toEqual([]);
  expect(warn).toHaveBeenCalledWith(
    "call record not saved: it exceeds 160 KiB or fails validation."
  );
});

it("makes retained observation callbacks inert after session disposal, including persistence", () => {
  const history = SessionManager.inMemory("/tmp");
  history.appendMessage(assistantMessage([fauxToolCall("bash", {}, { id: "shell" })]));
  const append = vi.fn();
  const session = displaySession(history, { append });
  session.message(
    {
      kind: "assistant",
      source: {},
      timestamp: 1,
      calls: [{ index: 0, id: "shell", name: "bash", args: {} }]
    },
    "live"
  );
  const call = session.coordinator.byId("shell")!;
  const row = { invalidate: vi.fn(), requestRender: vi.fn(), setExpanded: vi.fn() };
  session.coordinator.attach(call, row);
  const observation = session.beginObservation("shell", "pi:bash")!;
  observation.started();
  observation.preview({ text: "live preview" });
  observation.fact({ kind: "operation", outcome: "failure", exitCode: 1 });
  expect(call.lifecycle).toBe("executing");
  expect(call.liveOutput?.text).toBe("live preview");
  const retained = { ...call };
  session.dispose();
  vi.clearAllMocks();
  observation.started();
  observation.preview({ text: "late preview" });
  observation.fact({ kind: "operation", outcome: "success", exitCode: 0 });
  observation.fact({ kind: "saved-output", path: "/late" });
  observation.fact({ kind: "change", change: "modification", unavailable: "binary" });
  expect(call).toEqual(retained);
  expect(append).not.toHaveBeenCalled();
  expect(row.invalidate).not.toHaveBeenCalled();
  expect(row.requestRender).not.toHaveBeenCalled();
  expect(row.setExpanded).not.toHaveBeenCalled();
  expect(session.beginObservation("shell", "pi:bash")).toBeUndefined();
  expect(session.coordinator.calls.size).toBe(0);
});
