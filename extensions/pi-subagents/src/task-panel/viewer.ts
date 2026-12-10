import { isDeepStrictEqual } from "node:util";

import {
  contentText,
  type AssistantMessage,
  type ImageContent,
  type TextContent
} from "@earendil-works/pi-ai";
import {
  AssistantMessageComponent,
  BashExecutionComponent,
  BranchSummaryMessageComponent,
  CompactionSummaryMessageComponent,
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createPowerShellToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  CustomMessageComponent,
  ToolExecutionComponent,
  truncateTail,
  UserMessageComponent,
  type ToolRenderers
} from "@earendil-works/pi-coding-agent";
import { Container, Spacer, type Component, type TUI } from "@earendil-works/pi-tui";
import { displayText } from "@pi-mono/libs/tui/terminal-text";

import type {
  ToolOutput,
  Transcript,
  TranscriptItem,
  TranscriptMessage
} from "../history/transcript.ts";

type ViewerOptions = {
  ui: TUI;
  cwd: string;
  tools: ReadonlyMap<string, ToolRenderers>;
};

type Row =
  | { kind: "message"; component: Component; message: TranscriptMessage; streaming: boolean }
  | {
      kind: "tool";
      component: ToolExecutionComponent;
      name: string;
      args: unknown;
      output: ToolOutput | undefined;
      partial: boolean;
    };

const EXPANDABLE = [
  ToolExecutionComponent,
  BashExecutionComponent,
  CustomMessageComponent,
  CompactionSummaryMessageComponent,
  BranchSummaryMessageComponent
];

function expandable(component: Component): component is InstanceType<(typeof EXPANDABLE)[number]> {
  return EXPANDABLE.some((type) => component instanceof type);
}

type Renderers = ConstructorParameters<typeof ToolExecutionComponent>[4];

function displayValue(value: unknown): unknown {
  if (typeof value === "string") return displayText(value);
  if (Array.isArray(value)) return value.map(displayValue);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [displayText(key), displayValue(item)])
    );

  return value;
}

function displayContent(
  content: string | (TextContent | ImageContent)[]
): string | (TextContent | ImageContent)[] {
  if (typeof content === "string") return displayText(content);

  return content.map((block) =>
    block.type === "text" ? { ...block, text: displayText(block.text) } : block
  );
}

function displayAssistant(message: AssistantMessage): AssistantMessage {
  return {
    ...message,
    content: message.content.map((block) => {
      if (block.type === "text") return { ...block, text: displayText(block.text) };
      if (block.type === "thinking") return { ...block, thinking: displayText(block.thinking) };

      return block;
    }),
    ...(message.errorMessage === undefined
      ? {}
      : { errorMessage: displayText(message.errorMessage) })
  };
}

function builtInRenderers(cwd: string): Map<string, Renderers> {
  return new Map(
    [
      createReadToolDefinition(cwd),
      createBashToolDefinition(cwd),
      createPowerShellToolDefinition(cwd),
      createEditToolDefinition(cwd),
      createWriteToolDefinition(cwd),
      createGrepToolDefinition(cwd),
      createFindToolDefinition(cwd),
      createLsToolDefinition(cwd)
    ].map((definition): [string, Renderers] => [definition.name, definition])
  );
}

export class TranscriptViewer extends Container {
  private rows = new Map<string, Row>();
  private expanded = false;
  private renderers: Map<string, Renderers>;
  private unsubscribe: () => void;

  constructor(
    private transcript: Transcript,
    private options: ViewerOptions
  ) {
    super();
    this.renderers = new Map([...builtInRenderers(options.cwd), ...options.tools]);
    this.sync();
    this.unsubscribe = transcript.subscribe(() => {
      this.sync();
      options.ui.requestRender();
    });
  }

  private sync(): void {
    const rows = new Map<string, Row>();
    this.clear();

    for (const item of this.transcript.items()) {
      const row = item.kind === "tool" ? this.tool(item) : this.message(item);
      if (!row) continue;
      rows.set(item.key, row);
      const role = row.kind === "message" ? row.message.role : "";
      if (
        (role === "user" && this.children.length > 0) ||
        role === "compactionSummary" ||
        role === "branchSummary"
      )
        this.addChild(new Spacer(1));
      this.addChild(row.component);
    }

    this.rows = rows;
  }

  private message(item: Extract<TranscriptItem, { kind: "message" }>): Row | undefined {
    const previous = this.rows.get(item.key);
    const reused = previous?.kind === "message" ? previous : undefined;
    const row = { kind: "message" as const, message: item.message, streaming: item.streaming };

    if (reused) {
      const same =
        reused.message === item.message
          ? !item.streaming
          : isDeepStrictEqual(reused.message, item.message);
      if (same && reused.streaming === item.streaming)
        return { ...row, component: reused.component };

      if (
        reused.component instanceof AssistantMessageComponent &&
        item.message.role === "assistant"
      ) {
        reused.component.updateContent(displayAssistant(item.message), item.streaming);

        return { ...row, component: reused.component };
      }
    }

    const component = messageComponent(item.message, item.streaming, this.options.ui);
    if (!component) return;
    if (expandable(component)) component.setExpanded(this.expanded);

    return { ...row, component };
  }

  private tool(item: Extract<TranscriptItem, { kind: "tool" }>): Row {
    const { call, output, partial } = item;
    const previous = this.rows.get(item.key);
    const own = this.options.tools.has(call.name);
    const shown = (value: unknown) => (own ? value : displayValue(value));
    let reused = previous?.kind === "tool" && previous.name === call.name ? previous : undefined;
    let component = reused?.component;

    if (!component) {
      component = new ToolExecutionComponent(
        displayText(call.name),
        call.id,
        shown(call.arguments),
        { showImages: false },
        this.renderers.get(call.name),
        this.options.ui,
        this.options.cwd
      );
      component.setExpanded(this.expanded);
      reused = undefined;
    }

    if (reused && reused.args !== call.arguments) component.updateArgs(shown(call.arguments));
    if (
      output &&
      (reused?.output?.content !== output.content ||
        reused.output.details !== output.details ||
        reused.output.isError !== output.isError ||
        reused.partial !== partial)
    )
      component.updateResult(
        {
          ...output,
          content: output.content.map((block) =>
            block.type === "text"
              ? { ...block, text: own ? block.text : displayText(block.text) }
              : block
          ),
          details: shown(output.details)
        },
        partial
      );

    return {
      kind: "tool",
      component,
      name: call.name,
      args: call.arguments,
      output,
      partial
    };
  }

  setExpanded(expanded: boolean): void {
    this.expanded = expanded;
    for (const { component } of this.rows.values())
      if (expandable(component)) component.setExpanded(expanded);
  }

  dispose(): void {
    this.unsubscribe();
    this.rows.clear();
    this.clear();
  }
}

function messageComponent(
  message: TranscriptMessage,
  streaming: boolean,
  ui: TUI
): Component | undefined {
  switch (message.role) {
    case "assistant": {
      const component = new AssistantMessageComponent(undefined, true);
      component.updateContent(displayAssistant(message), streaming);

      return component;
    }

    case "bashExecution": {
      const command = displayText(message.command);
      const output = displayText(message.output);
      const component = new BashExecutionComponent(command, ui, message.excludeFromContext);
      if (output) component.appendOutput(output);
      component.setComplete(
        message.exitCode,
        message.cancelled,
        message.truncated ? { ...truncateTail(output), truncated: true } : undefined,
        message.fullOutputPath === undefined ? undefined : displayText(message.fullOutputPath),
        message.fullOutputError === undefined ? undefined : displayText(message.fullOutputError)
      );

      return component;
    }

    case "user": {
      const text = contentText(displayContent(message.content));

      return text ? new UserMessageComponent(text) : undefined;
    }

    case "custom":
      return message.display
        ? new CustomMessageComponent(
            {
              ...message,
              customType: displayText(message.customType),
              content: displayContent(message.content)
            },
            undefined
          )
        : undefined;
    case "compactionSummary":
      return new CompactionSummaryMessageComponent({
        ...message,
        summary: displayText(message.summary)
      });
    case "branchSummary":
      return new BranchSummaryMessageComponent({
        ...message,
        summary: displayText(message.summary)
      });
    default:
      return;
  }
}
