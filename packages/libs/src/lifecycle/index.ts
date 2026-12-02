import type {
  AgentStartEvent,
  ExtensionAPI,
  ExtensionContext,
  ExtensionHandler,
  SessionShutdownEvent
} from "@earendil-works/pi-coding-agent";
import { errorMessage } from "@pi-mono/utils/errors";

import { rendezvous } from "../coordination/index.ts";
import { LifecycleCoordinator, type StartupHandler } from "./coordinator.ts";

export type LifecycleAPI = Pick<ExtensionAPI, "events" | "on" | "registerShortcut">;

type RunHandler<Event> = (event: Event, ctx: ExtensionContext, at: number) => Promise<void> | void;

export type LifecycleParticipant = {
  onSessionStart(handler: StartupHandler): () => void;
  onSessionShutdown(
    revoke: () => void,
    cleanup?: ExtensionHandler<SessionShutdownEvent>
  ): () => void;
  onAgentStart(handler: RunHandler<AgentStartEvent>): () => void;
};

const protocol = { name: "lifecycle", version: 2 };

export function joinLifecycle(pi: LifecycleAPI, options: { id: string }): LifecycleParticipant {
  const coordinator = rendezvous(pi.events, protocol, (host) => new LifecycleCoordinator(host));
  const participant = coordinator.roster.join(options.id);
  let closing = false;
  pi.on("session_start", (_event, ctx) => coordinator.open(participant, pi.events, ctx));

  const registerShortcut: LifecycleAPI["registerShortcut"] = (key, shortcut) =>
    pi.registerShortcut(key, shortcut);

  return {
    onSessionStart: (handler) => {
      if (!closing) {
        closing = true;
        pi.on("resources_discover", (_event, ctx) =>
          coordinator.close(participant, pi.events, ctx)
        );
      }

      return registration((active) =>
        pi.on("session_start", (event, ctx) =>
          active()
            ? coordinator.startup(participant, registerShortcut, event, ctx, handler)
            : undefined
        )
      );
    },
    onSessionShutdown: (revoke, cleanup) => {
      const entry = coordinator.addRevoker(participant, revoke);

      return registration(
        (active) =>
          pi.on("session_shutdown", async (event, ctx) => {
            if (!active()) return;
            const revoked = coordinator.revoke(entry, pi.events, event);

            try {
              if (active()) await cleanup?.(event, ctx);
            } catch (error) {
              if (!revoked) throw error;
              throw new AggregateError(
                [revoked.error, error],
                `revoke failed: ${errorMessage(revoked.error)}; cleanup failed: ${errorMessage(error)}`
              );
            }

            if (revoked) throw revoked.error;
          }),
        () => coordinator.removeRevoker(entry)
      );
    },
    onAgentStart: (handler) =>
      registration((active) =>
        pi.on("agent_start", (event, ctx) =>
          active() ? handler(event, ctx, coordinator.mark(pi.events, event)) : undefined
        )
      )
  };
}

function registration(
  subscribe: (active: () => boolean) => () => void,
  remove?: () => void
): () => void {
  let active = true;
  const off = subscribe(() => active);

  return () => {
    active = false;
    remove?.();
    off();
  };
}
