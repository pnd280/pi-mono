import {
  contentText,
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  type FauxResponseFactory,
  type ImageContent
} from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
  InlineExtension
} from "@earendil-works/pi-coding-agent";
import { vi } from "vite-plus/test";

import { createSdkSession, createSdkWorkspace } from "../validation/sdk-session/index.ts";

export const loadOrders: ["a" | "b", "a" | "b"][] = [
  ["a", "b"],
  ["b", "a"]
];

export const ranks = { a: 200, b: 100 };

export const named = <Id extends string>(
  ids: readonly Id[],
  factory: (id: Id, pi: ExtensionAPI) => void
): InlineExtension[] => ids.map((id) => ({ name: id, factory: (pi) => factory(id, pi) }));

type ProviderRequest = { systemPrompt: string; userText: string; images: ImageContent[] };

export async function coordinationHost(
  extensions: InlineExtension[],
  options: { appendSystemPrompt?: string } = {}
) {
  const requests: ProviderRequest[] = [];
  const faux = fauxProvider({ provider: "faux", models: [{ id: "test" }] });
  faux.setResponses(
    Array.from({ length: 4 }, (): FauxResponseFactory => (context) => {
      const user = context.messages.filter((message) => message.role === "user").at(-1);
      const content = user?.content ?? "";
      requests.push({
        systemPrompt: getCurrentSystemPrompt(context.messages),
        userText: contentText(content, ""),
        images:
          typeof content === "string"
            ? []
            : content.filter((part): part is ImageContent => part.type === "image")
      });

      return fauxAssistantMessage("Offline response");
    })
  );
  const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
  const { session, errors } = await createSdkSession(
    await createSdkWorkspace("libs-coordination-"),
    {
      ...options,
      extensions,
      provider: faux.provider,
      model: faux.models[0],
      mode: "rpc",
      ui: { notify }
    }
  );
  const bind = () =>
    session.bindExtensions({
      mode: "rpc",
      uiContext: { ...session.extensionRunner.createContext().ui, notify },
      onError: (error) => {
        errors.push(error);
      }
    });

  return { session, requests, notify, errors, bind };
}
