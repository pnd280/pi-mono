import { existsSync } from "node:fs";

import {
  parseArgs,
  SessionManager,
  type Args,
  type ExtensionAPI,
  type SessionEntry
} from "@earendil-works/pi-coding-agent";
import { OwnedHooks } from "@pi-mono/libs/owned-hooks";
import { z } from "zod";

import { resolveParentSession } from "./parent.ts";

const referenceSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0);
const startupClaim = Symbol.for("pi-session-utils.parent-session-startup");
const FRESH_ENTRIES: ReadonlySet<SessionEntry["type"]> = new Set([
  "model_change",
  "thinking_level_change",
  "session_info"
]);

function applyStartupParent(manager: SessionManager, args: Args): void {
  if (
    args.continue ||
    args.resume ||
    args.session !== undefined ||
    args.sessionId !== undefined ||
    args.fork !== undefined
  ) {
    throw new Error(
      "--parent-session cannot be combined with --continue, --resume, --session, --session-id, or --fork"
    );
  }

  const reference = referenceSchema.safeParse(args.unknownFlags.get("parent-session"));
  if (!reference.success)
    throw new Error("--parent-session requires a session file or exact session ID");
  const file = manager.getSessionFile();
  const header = manager.getHeader();
  const hasHistory = manager.getEntries().some((entry) => !FRESH_ENTRIES.has(entry.type));

  if (!header || header.parentSession || hasHistory || (file && existsSync(file))) {
    throw new Error("--parent-session only applies to a fresh session");
  }

  const sessionDir =
    manager.getSessionDir() || args.sessionDir || process.env.PI_CODING_AGENT_SESSION_DIR;
  header.parentSession = resolveParentSession(reference.data, {
    cwd: manager.getCwd(),
    sessionDir
  });
}

export function installParentSessionStartup(pi: Pick<ExtensionAPI, "on" | "getFlag">): void {
  const args = parseArgs(process.argv.slice(2));
  if (!args.unknownFlags.has("parent-session") || args.help || args.listModels !== undefined)
    return;
  if (Reflect.get(SessionManager.prototype, startupClaim) === true) return;
  Reflect.set(SessionManager.prototype, startupClaim, true);
  const hooks = new OwnedHooks();
  // oxlint-disable-next-line typescript/unbound-method
  const original = SessionManager.prototype.buildSessionContext;
  let active = true;

  const dispose = () => {
    active = false;
    hooks.restore();
  };

  hooks.replace(SessionManager.prototype, "buildSessionContext", function (this: SessionManager) {
    if (active && pi.getFlag("parent-session") !== undefined) {
      dispose();
      applyStartupParent(this, args);
    }

    return original.call(this);
  });
  pi.on("session_shutdown", dispose);
}
