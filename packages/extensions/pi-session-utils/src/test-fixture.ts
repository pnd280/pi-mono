import { registerSessionCommand } from "./commands.ts";

type SeshHandler = Parameters<
  Parameters<typeof registerSessionCommand>[0]["registerCommand"]
>[1]["handler"];

export function registerSesh(): SeshHandler {
  const handlers: SeshHandler[] = [];
  registerSessionCommand(
    { registerCommand: (_name, options) => void handlers.push(options.handler) },
    { command: async () => {}, cancel: () => {} }
  );
  const [handler] = handlers;
  if (!handler) throw new Error("/sesh was not registered");

  return handler;
}
