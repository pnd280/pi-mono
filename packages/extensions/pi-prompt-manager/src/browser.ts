import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { MissingCancelKeyError } from "@pi-mono/libs/tui/keybindings";
import {
  openBrowser as openSharedBrowser,
  type BrowserOptions,
  type BrowserSnapshot
} from "@pi-mono/libs/tui/open-browser";

import { assertRestorable, type RestorationRequest, type ViewRequest } from "./manager.ts";
import {
  errorMessage,
  PromptError,
  type Collection,
  type Occurrence,
  type MutationResult,
  type Repository,
  type Snapshot,
  unusableRecordsWarning
} from "./model.ts";
import { initialHistoryQuery, prepareItems, searchText, type SearchItem } from "./search.ts";

type PromptItem = SearchItem & { removable: boolean };

// Match Pi's session picker; its formatSessionDate helper is not exported.
const relativeTimeUnits = [
  [365 * 86400, "y"],
  [30 * 86400, "mo"],
  [7 * 86400, "w"],
  [86400, "d"],
  [3600, "h"],
  [60, "m"]
] as const;

function relativeTime(time: number | undefined, now: number): string {
  if (time === undefined) return "Unknown time";
  const seconds = Math.abs(now - time) / 1000;

  for (const [duration, unit] of relativeTimeUnits) {
    if (seconds >= duration)
      return `${time > now ? "+" : ""}${Math.floor(seconds / duration)}${unit}`;
  }

  return "now";
}

type BrowserPorts = {
  read: Repository["read"];
  copy(target: Occurrence): Promise<void>;
  remove(collection: Collection, target: Occurrence): Promise<MutationResult>;
  notify(message: string, severity: "error" | "warning"): void;
};

/** The status row: the access mode, and what a deletion can drop. The full warnings go to `report`. */
async function browserSnapshot(
  snapshot: Snapshot,
  signal: AbortSignal,
  report: (warnings: readonly string[]) => void
): Promise<BrowserSnapshot<PromptItem>> {
  const items = await prepareItems(snapshot, signal);
  signal.throwIfAborted();
  report(snapshot.warnings);
  const drops = snapshot.warnings.includes(unusableRecordsWarning);
  let message = drops ? "Delete can drop unusable records." : snapshot.warnings[0];
  if (snapshot.access === "read-only") message = "Read-only: copy/restore; repair collection.";
  else if (snapshot.access === "delete-only")
    message = drops
      ? "Recovery: delete can drop unusable records."
      : "Recovery: additions disabled.";

  return {
    items: items.map((item) => ({
      ...item,
      removable: item.occurrence.identity === "valid" && snapshot.access !== "read-only"
    })),
    ...(message ? { message } : {})
  };
}

const formatRows: BrowserOptions<PromptItem>["format"] = (items, theme) => {
  const now = Date.now();
  const ageWidth = Math.max(3, ...items.map((item) => relativeTime(item.time, now).length));

  return {
    items: items.map((item) => ({
      value: item.occurrence.key,
      label: `${relativeTime(item.time, now).padEnd(ageWidth)}  ${item.summary}`
    })),
    layout: {
      truncatePrimary: ({ text, maxWidth, isSelected }) => {
        const label = truncateToWidth(text, maxWidth);

        return isSelected
          ? label
          : theme.fg("muted", label.slice(0, ageWidth)) + label.slice(ageWidth);
      }
    }
  };
};

export async function openBrowser(
  ui: Pick<ExtensionContext["ui"], "custom">,
  ports: BrowserPorts,
  request: ViewRequest
): Promise<void> {
  let restoration: RestorationRequest | undefined;

  const requestRestoration = (item: PromptItem, deleteAfterRestore: boolean) => {
    try {
      assertRestorable(item.occurrence.source.text);
      restoration = { target: item.occurrence, deleteAfterRestore };

      return true;
    } catch (error) {
      ports.notify(errorMessage(error), "error");

      return false;
    }
  };

  // Each warning shows once per collection while the view is open, also across reloads.
  const reported = new Set<string>();

  const report = (collection: Collection) => (warnings: readonly string[]) => {
    for (const warning of warnings) {
      if (reported.has(`${collection}:${warning}`)) continue;
      reported.add(`${collection}:${warning}`);
      ports.notify(warning, "warning");
    }
  };

  const collections: Collection[] = ["history", "drafts"];
  const browser: BrowserOptions<PromptItem> = {
    sections: collections.map((collection) => ({
      id: collection,
      label: collection === "history" ? "History" : "Saved drafts",
      initialQuery: collection === "history" ? initialHistoryQuery(request.initialEditor) : "",
      load: async (signal) => {
        const result = await ports.read(collection, signal);
        if (result.status === "unavailable") throw new PromptError(result.message);

        return browserSnapshot(result, signal, report(collection));
      },
      confirm: { label: "restore", run: (item) => requestRestoration(item, false) },
      ...(collection === "drafts"
        ? {
            alternate: {
              label: "restore then delete",
              run: (item: PromptItem) => requestRestoration(item, true)
            }
          }
        : {}),
      copy: (item) => ports.copy(item.occurrence),
      remove: {
        label: "delete",
        confirmation: "Delete again to confirm (1.5s)",
        pending: "Deleting entry…",
        durationMs: 1500,
        enabled: (item) => item.removable,
        run: async (item, signal) => {
          const result = await ports.remove(collection, item.occurrence);

          return result.status === "committed"
            ? browserSnapshot(result.snapshot, signal, report(collection))
            : undefined;
        }
      }
    })),
    initialSection: request.collection,
    key: (item) => item.occurrence.key,
    search: searchText,
    format: formatRows,
    preview: (item) => ({
      text: item.display,
      metadata:
        item.time === undefined
          ? "Unknown time"
          : new Date(item.time).toLocaleString(undefined, { timeZoneName: "longOffset" })
    }),
    ...(request.inspectionIndex === undefined
      ? {}
      : {
          inspection: {
            index: request.inspectionIndex,
            title: `Draft ${request.inspectionIndex} · Inspection`,
            missingMessage: "Draft number is outside the current collection."
          }
        })
  };

  await openSharedBrowser({
    ui,
    signal: request.signal,
    browser,
    onError: (error) => ports.notify(errorMessage(error), "error"),
    onInputRoutingUnavailable: () =>
      ports.notify(
        "Prompt browser fullscreen input routing is unavailable on this host. Use regular mode if controls do not respond.",
        "warning"
      ),
    afterClose: () => request.afterClose(restoration)
  }).catch((error: unknown) => {
    // `errorMessage` hides other messages; this one only names the binding to fix.
    throw error instanceof MissingCancelKeyError ? new PromptError(error.message) : error;
  });
}
