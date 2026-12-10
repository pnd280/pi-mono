import type {
  ExtensionUIContext,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse
} from "@earendil-works/pi-coding-agent";
import { displayText } from "@pi-mono/libs/tui/terminal-text";

import { boundedText } from "../result.ts";

type Dialog = Extract<RpcExtensionUIRequest, { method: "select" | "confirm" | "input" | "editor" }>;

const DIALOG_METHODS: ReadonlySet<string> = new Set(["select", "confirm", "input", "editor"]);

const isDialog = (request: RpcExtensionUIRequest): request is Dialog =>
  DIALOG_METHODS.has(request.method);

function editorText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").trim();
}

export async function forwardDialog(
  request: RpcExtensionUIRequest,
  description: string,
  ui: Pick<ExtensionUIContext, "select" | "confirm" | "input" | "editor">,
  signal: AbortSignal
): Promise<RpcExtensionUIResponse | undefined> {
  if (!isDialog(request)) return undefined;
  const respond = (
    answer: { cancelled: true } | { confirmed: boolean } | { value: string }
  ): RpcExtensionUIResponse => ({ type: "extension_ui_response", id: request.id, ...answer });
  const cancelled = respond({ cancelled: true });
  if (signal.aborted) return cancelled;
  const clean = (text: string) => displayText(boundedText(text));
  const title = clean(`[subagent: ${description}] ${request.title}`);
  const options = {
    signal,
    ...("timeout" in request ? { timeout: request.timeout } : {})
  };

  switch (request.method) {
    case "confirm":
      return {
        type: "extension_ui_response",
        id: request.id,
        confirmed: await ui.confirm(title, clean(request.message), options)
      };

    case "select": {
      const cleaned = request.options.map(clean);
      const labels =
        new Set(cleaned).size === cleaned.length
          ? cleaned
          : cleaned.map((label, index) => `${index + 1}. ${label}`);
      const answer = await ui.select(title, labels, options);
      const original = answer === undefined ? undefined : request.options[labels.indexOf(answer)];

      return original === undefined ? cancelled : respond({ value: original });
    }

    case "input": {
      const answer = await ui.input(
        title,
        request.placeholder === undefined ? undefined : clean(request.placeholder),
        options
      );

      return answer === undefined ? cancelled : respond({ value: answer });
    }

    case "editor": {
      const { prefill } = request;
      const shown = prefill === undefined ? undefined : clean(prefill);
      const answer = await ui.editor(title, shown);
      if (answer === undefined) return cancelled;
      const unchanged =
        prefill !== undefined &&
        shown !== undefined &&
        (answer === shown || answer === editorText(shown));

      return respond({ value: unchanged ? prefill : answer });
    }
  }
}
