import { readFileSync } from "node:fs";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

function olderThan(running: string, minimum: string): boolean {
  const left = running.split(".").map((part) => Number.parseInt(part, 10));
  const right = minimum.split(".").map((part) => Number.parseInt(part, 10));

  for (let index = 0; index < right.length; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);

    if (difference !== 0) return difference < 0;
  }

  return false;
}

export default function nodeEngineNotice(pi: ExtensionAPI): void {
  const path = new URL("./package.json", import.meta.url);
  const manifest: unknown = JSON.parse(readFileSync(path, "utf8"));
  const name = field(manifest, "name");
  const range = field(field(manifest, "engines"), "node");

  if (typeof name !== "string" || typeof range !== "string") {
    throw new TypeError(`${path.pathname}: expected name and engines.node`);
  }

  const minimum = range.slice(">=".length);
  const running = process.versions.node;

  if (!olderThan(running, minimum)) return;

  pi.on("session_start", (event, ctx) => {
    if (event.reason !== "startup") return;

    ctx.ui.notify(
      `${name}: the extensions require Node.js ${minimum} or later, but Pi runs on Node.js ${running}. Some features fail with errors until you upgrade Node.js.`,
      "warning"
    );
  });
}
