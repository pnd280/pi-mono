import { fauxToolCall, type JsonObject } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { nativeAdapter } from "../adapters/native/index.ts";
import type { DisplayCall, DisplayFact, Outcome } from "../contracts.ts";
import { parseRetainedPatch } from "../diff.ts";
import { assistantMessage } from "../test-fixture.ts";
import { TranscriptMessages } from "./messages.ts";
import { CALL_TYPE, parseCallRecord } from "./metadata.ts";
import { DisplaySession } from "./session.ts";

type Options = Partial<Pick<ConstructorParameters<typeof DisplaySession>[0], "append" | "warn">>;

function displaySession(history: SessionManager, options: Options = {}): DisplaySession {
  const session = new DisplaySession({
    runtime: "saved-calls",
    cwd: "/tmp",
    history,
    tools: () => ({ adapter: nativeAdapter, args: (_name, args) => args }),
    expanded: () => false,
    append() {},
    warn() {},
    savedPaths: new Map(),
    ...options
  });
  onTestFinished(() => session.dispose());

  return session;
}

type LiveCall = {
  id: string;
  name: string;
  args: JsonObject;
  facts: readonly DisplayFact[];
  outcome: Outcome;
};

function runLive({ id, name, args, facts, outcome }: LiveCall, options: Options = {}) {
  const history = SessionManager.inMemory("/tmp");
  const session = displaySession(history, {
    append: history.appendCustomEntry.bind(history),
    ...options
  });
  const result = {
    content: [{ type: "text" as const, text: "published body" }],
    details: undefined
  };
  const assistant = history.appendMessage(assistantMessage([fauxToolCall(name, args, { id })], 1));
  session.message(
    { kind: "assistant", source: {}, timestamp: 1, calls: [{ index: 0, id, name, args }] },
    "live"
  );
  const sink = session.beginObservation(id, nativeAdapter(name)!.id)!;
  for (const fact of facts) sink.fact(fact);
  session.result(id, result, { outcome });
  const message = {
    role: "toolResult" as const,
    toolCallId: id,
    toolName: name,
    content: result.content,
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

it("saves and replays an applied write whose observed patch differs from its content although Pi reported failure", () => {
  const observed = "@@ -0,0 +1,1 @@\n+other\n";
  const live = runLive({
    id: "write",
    name: "write",
    args: { path: "new.ts", content: "line\n" },
    facts: [
      { kind: "change", change: "creation", patch: observed },
      { kind: "operation", outcome: "success" }
    ],
    outcome: "failure"
  });
  expect(live.records).toEqual([
    {
      entry: live.entry,
      toolCallId: "write",
      operation: true,
      applied: true,
      change: { kind: "creation", patch: observed }
    }
  ]);
  const call = replay(live.history, "write");
  expect(call.operation).toEqual(live.call.operation);
  expect(call.operation?.outcome).toBe("success");
  expect(parseRetainedPatch(call.change?.patch ?? "")?.hunks).toEqual(
    parseRetainedPatch(observed)?.hunks
  );
});

const callRecord = { entry: "a1b2c3d4", toolCallId: "toolu_1" };

it("projects call records onto the listed facts", () => {
  const facts = {
    cancelled: true,
    change: { kind: "modification", patch: "@@ -1 +1 @@\n-a\n+b\n" },
    nested: { "3/1": { path: "src/big.ts", lines: [120, 80], applied: true } }
  };
  expect(
    parseCallRecord({
      ...callRecord,
      ...facts,
      output: "secret",
      change: { ...facts.change, output: "secret" },
      nested: { "3/1": { ...facts.nested["3/1"], output: "secret" } }
    })
  ).toEqual({ ...callRecord, ...facts });
});

it.each([
  {
    label: "patch above the patch limit",
    fields: { change: { kind: "creation", patch: "é".repeat(70 * 1024) } }
  },
  { label: "unknown field above the record limit", fields: { extra: "é".repeat(90 * 1024) } }
])("rejects a saved call record with a $label", ({ fields }) => {
  expect(parseCallRecord({ ...callRecord, ...fields })).toBeUndefined();
});

it("refuses to append a live record above the record limit and keeps its live facts", () => {
  const observed = `@@ -1 +1 @@\n-a\n+${"\u0001".repeat(40 * 1024)}\n`;
  const append = vi.fn();
  const warn = vi.fn();
  const live = runLive(
    {
      id: "edit",
      name: "edit",
      args: { path: "a.ts" },
      facts: [{ kind: "change", change: "modification", patch: observed }],
      outcome: "success"
    },
    { append, warn }
  );
  expect(append).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("call record not saved"));
  expect(live.call.change).toMatchObject({ change: "modification", patch: observed });
});
