import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import {
  contentText,
  createProvider,
  fauxToolCall,
  getCurrentTools,
  type JsonObject,
  type ProviderStreams,
  type StreamOptions
} from "@earendil-works/pi-ai";
import { createReadToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFixtureStream, type FixtureStreamContext } from "@pi-mono/libs/validation/provider";
import { quotePosixShellArgument } from "@pi-mono/utils/shell";
import { createToolDisplayRenderers } from "pi-tool-display/renderers";

import { NAMED_FILES } from "./workspace.ts";

type PlannedCall = { name: string; args: JsonObject };

const pause = (ms: number, signal: AbortSignal | undefined) =>
  setTimeout(ms, undefined, { signal });

const SUMMARY_TURNS: readonly { calls: number; text?: string }[] = [
  { calls: 3, text: "Summary fixture: prose before the first run." },
  { calls: 1 },
  { calls: 1 },
  { calls: 1 },
  { calls: 2, text: "Prose before the second run." },
  { calls: 1, text: "Prose before a long-running tail." }
];

function scenarios(cwd: string): ReadonlyMap<string, readonly PlannedCall[]> {
  const path = (name: string) => join(cwd, name);
  const call = (name: string, args: JsonObject): PlannedCall => ({ name, args });
  const read = (name: string) => call("read", { path: path(name), limit: 5 });
  const page = (target: string) => call("read", { path: target, offset: 15, limit: 2 });
  const ls = (target: string) => call("ls", { path: target });
  const grep = (pattern: string, target: string, limit?: number) =>
    call(
      "grep",
      limit === undefined ? { pattern, path: target } : { pattern, path: target, limit }
    );
  const edit = (name: string, ...pairs: readonly [string, string][]) =>
    call("edit", {
      path: path(name),
      edits: pairs.map(([oldText, newText]) => ({ oldText, newText }))
    });
  const shell = (source: string) =>
    call("bash", {
      command: `${quotePosixShellArgument(process.execPath)} -e ${quotePosixShellArgument(source)}`
    });

  const summaryCheck = shell(
    `const fs = require("node:fs"); const file = ${JSON.stringify(path("summary.txt"))}; if (!fs.existsSync(file) || !fs.readFileSync(file, "utf8").includes("final")) { console.error("summary check failed: summary.txt is not final"); process.exitCode = 1; }`
  );

  return new Map([
    [
      "summary",
      [
        read("a/alpha.txt"),
        read("a/beta.txt"),
        summaryCheck,
        call("write", { path: path("summary.txt"), content: "status: draft\n" }),
        edit("summary.txt", ["draft", "final"]),
        summaryCheck,
        read("a/alpha.txt"),
        ls(path("a")),
        shell(
          "let n = 0; const timer = setInterval(() => { console.log(`tail output ${++n}`); if (n === 16) clearInterval(timer); }, 500);"
        )
      ]
    ],
    ["explore", [read("a.ts"), read("b.ts"), read("a.ts"), read("missing.txt"), ls(cwd)]],
    [
      "scopes",
      [
        ls(cwd),
        read("a.ts"),
        read("a.ts"),
        ls(path("src")),
        grep("value", path("src/./")),
        read("src/c.ts"),
        read("src/missing.ts"),
        read("b.ts")
      ]
    ],
    [
      "native-mixed",
      [
        ls("a/"),
        grep("alpha", "a/", 2),
        read("a/alpha.txt"),
        page(path("a/alpha.txt")),
        read("a/alpha.txt")
      ]
    ],
    [
      "normalization",
      [
        ls("a/"),
        grep("alpha", "./a/nested/../", 2),
        read("a/alpha.txt"),
        page("./a/nested/../beta.txt")
      ]
    ],
    [
      "exceptions",
      [read("a/alpha.txt"), read("a/missing.txt"), read("a/image.png"), read("a/beta.txt")]
    ],
    ["filenames", NAMED_FILES.map((name) => page(path(`a/${name}`)))],
    [
      "thinking",
      [read("a/alpha.txt"), read("a/beta.txt"), read("a/alpha.txt"), read("a/beta.txt")]
    ],
    [
      "buffered",
      [
        shell('console.log("shell one");'),
        shell('console.log("shell two");'),
        read("a/alpha.txt"),
        read("a/beta.txt"),
        shell('console.log("shell three");'),
        shell('console.log("shell four");'),
        read("a/alpha.txt")
      ]
    ],
    ["images", [read("a.ts"), read("image.png"), read("b.ts")]],
    [
      "diff",
      [
        call("write", { path: path("created.ts"), content: 'export const created = "界😀";\n' }),
        edit("a.ts", ['"before"', '"after"']),
        edit("b.ts", ["value2 = 2", "value2 = 200"], ["value70 = 70", "value70 = 700"])
      ]
    ],
    [
      "output",
      [
        shell(
          'let n = 0; const timer = setInterval(() => { process.stdout.write(("界😀 " + "x".repeat(1024) + "\\n").repeat(256)); if (++n === 6) clearInterval(timer); }, 350);'
        ),
        shell('process.stdout.write("published failure example\\n"); process.exitCode = 7;')
      ]
    ],
    ["cancel", [shell('console.log("Cancel this call with Esc"); setTimeout(() => {}, 30000);')]],
    ["public", [call("display_fixture_read", { path: path("a.ts") })]]
  ]);
}

async function streamCalls(
  { message, events }: FixtureStreamContext,
  calls: readonly PlannedCall[],
  options: { buffered: boolean; signal: AbortSignal | undefined }
): Promise<void> {
  for (const planned of calls) {
    if (!options.buffered) await pause(120, options.signal);
    const contentIndex = message.content.length;
    const call = fauxToolCall(planned.name, {}, { id: randomUUID() });
    message.content.push(call);
    events.push({ type: "toolcall_start", contentIndex, partial: message });
    if (!options.buffered) await pause(120, options.signal);
    call.arguments = planned.args;
    events.push({
      type: "toolcall_delta",
      contentIndex,
      delta: JSON.stringify(call.arguments),
      partial: message
    });
    events.push({ type: "toolcall_end", contentIndex, toolCall: call, partial: message });
  }
}

function pendingCalls(
  prompt: string,
  plan: readonly PlannedCall[],
  completed: number,
  appendText: (text: string) => void
): readonly PlannedCall[] {
  if (prompt === "thinking") return plan.slice(completed, completed + 1);

  if (prompt === "summary") {
    let start = 0;
    const turn = SUMMARY_TURNS.find((candidate) => {
      if (start === completed) return true;
      start += candidate.calls;

      return false;
    });
    if (turn?.text) appendText(turn.text);

    return turn ? plan.slice(completed, completed + turn.calls) : [];
  }

  if (prompt === "buffered")
    return plan.slice(completed, completed + ([3, 1, 1, 1, 2][completed] ?? 1));

  return completed > 0 ? [] : plan;
}

function createDisplayFixtureStream(cwd: string): ProviderStreams["stream"] {
  const plans = scenarios(cwd);

  return (model, context, { signal }: StreamOptions = {}) =>
    createFixtureStream({
      model,
      signal,
      async run(fixture) {
        const { message: output, events, text: appendText } = fixture;
        let userIndex = context.messages.length - 1;
        while (userIndex >= 0 && context.messages[userIndex]?.role !== "user") userIndex--;
        const user = context.messages[userIndex];
        const prompt = user?.role === "user" ? contentText(user.content).trim() : "";
        const plan = plans.get(prompt);

        if (!plan) {
          appendText(`Choose a fixture prompt: ${[...plans.keys()].join(", ")}.`);

          return "stop";
        }

        const completed = context.messages
          .slice(userIndex + 1)
          .filter((message) => message.role === "toolResult").length;
        const available = new Set(getCurrentTools(context.messages).map((tool) => tool.name));
        const missing = plan.filter((call) => !available.has(call.name));

        if (missing.length > 0) {
          appendText(
            `Skipped fixture ${prompt}: unavailable tools ${[...new Set(missing.map((call) => call.name))].join(", ")}.`
          );

          return "stop";
        }

        const pending = pendingCalls(prompt, plan, completed, appendText);

        if (pending.length > 0) {
          if (prompt === "thinking" || prompt === "buffered") {
            const contentIndex = output.content.length;
            const thought = `Fixture thought before call ${completed + 1}.`;
            output.content.push({ type: "thinking", thinking: thought });
            events.push({ type: "thinking_start", contentIndex, partial: output });
            events.push({ type: "thinking_delta", contentIndex, delta: thought, partial: output });
            await pause(1000, signal);
            events.push({ type: "thinking_end", contentIndex, content: thought, partial: output });
            if (prompt === "thinking" && completed === 2)
              appendText(
                "Visible explanation: this remains a group boundary even when thinking is hidden."
              );
          }

          await streamCalls(fixture, pending, { buffered: prompt === "buffered", signal });

          return "toolUse";
        }

        appendText(
          `Fixture finished: ${prompt}. Inspect the tool rows; failures may be intentional.`
        );

        return "stop";
      }
    });
}

export default function displayFixture(pi: ExtensionAPI): void {
  const cwd = process.cwd();
  const stream = createDisplayFixtureStream(cwd);
  const model = {
    api: "display-fixture",
    provider: "display-fixture",
    baseUrl: "http://localhost.invalid",
    reasoning: false,
    contextWindow: 200000,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  };

  pi.registerProvider(
    createProvider({
      id: "display-fixture",
      auth: {
        apiKey: {
          name: "Offline fixture",
          resolve: async () => ({ auth: { apiKey: "offline-fixture" }, source: "fixture" })
        }
      },
      models: [
        { ...model, id: "scripted", name: "Offline display fixture", input: ["text", "image"] },
        {
          ...model,
          id: "scripted-text",
          name: "Offline display fixture, text only",
          input: ["text"]
        }
      ],
      api: { stream, streamSimple: stream }
    })
  );
  pi.registerTool({
    ...createReadToolDefinition(cwd),
    name: "display_fixture_read",
    ...createToolDisplayRenderers("display_fixture_read")
  });
}
