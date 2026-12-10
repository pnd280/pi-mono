import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function releaseCheckProvider(pi: ExtensionAPI) {
  const faux = fauxProvider({ provider: "release-check", models: [{ id: "model" }] });
  faux.setResponses([fauxAssistantMessage("ok")]);
  pi.registerProvider(faux.provider);
}
