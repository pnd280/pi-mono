import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import {
  formatNoticeRefs,
  NOTICE_MESSAGE,
  profileNoticeSchema,
  type ProfileNoticeDetails,
  type ProfileRef
} from "./notice.ts";
import type { Profile } from "./settings.ts";

export const SELECTION_ENTRY = "pi-profiles.selection";

export const RUN_ENTRY = "pi-profiles.run";

const selectionSchema = z.union([
  z.object({
    name: z.string(),
    scope: z.enum(["global", "project"])
  }),
  z.object({
    name: z.undefined().optional(),
    scope: z.undefined().optional()
  })
]);

export type Selection = z.output<typeof selectionSchema>;

export const selectionOf = (profile: Profile | undefined): Selection =>
  profile ? { name: profile.name, scope: profile.scope } : {};

const runSchema = z.strictObject({});

type EffectiveProfile = { profile: ProfileRef | undefined };

export function profileNotice(branch: readonly SessionEntry[], profiles: readonly Profile[]) {
  const lastRun = lastRunProfile(branch);
  if (!lastRun) return undefined;

  const selection = latestSelection(branch);
  const currentProfile = selectedProfile(selection, profiles);
  const current = currentProfile && { name: currentProfile.name, scope: currentProfile.scope };
  const previous = lastRun.profile;
  if (sameRef(previous, current)) return undefined;

  let details: ProfileNoticeDetails;
  if (previous && current) details = { kind: "switched", from: previous, to: current };
  else if (current) details = { kind: "set", to: current };
  else if (previous)
    details = {
      kind: sameRef(previous, selectionRef(selection)) ? "unavailable" : "cleared",
      from: previous
    };
  else return undefined;

  return {
    customType: NOTICE_MESSAGE,
    content: formatNoticeContent(details, currentProfile?.description),
    display: true,
    details
  };
}

export const runRecord = (branch: readonly SessionEntry[], profiles: readonly Profile[]) =>
  selectedProfile(latestSelection(branch), profiles) || !lastRunProfile(branch)?.profile
    ? undefined
    : {};

function lastRunProfile(branch: readonly SessionEntry[]): EffectiveProfile | undefined {
  let ran = false;

  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    ran ||= isRunEntry(entry);
    const recorded = ran ? recordedProfile(entry) : undefined;
    if (recorded) return recorded;
  }

  return ran ? { profile: undefined } : undefined;
}

const isRunEntry = (entry: SessionEntry | undefined) =>
  (entry?.type === "message" && entry.message.role === "assistant") ||
  (entry?.type === "custom_message" && entry.customType === NOTICE_MESSAGE) ||
  (entry?.type === "custom" && entry.customType === RUN_ENTRY);

function recordedProfile(entry: SessionEntry | undefined): EffectiveProfile | undefined {
  if (entry?.type === "custom_message" && entry.customType === NOTICE_MESSAGE) {
    const notice = profileNoticeSchema.safeParse(entry.details).data;
    if (!notice) return undefined;

    return notice.kind === "switched" || notice.kind === "set"
      ? { profile: notice.to }
      : { profile: undefined };
  }

  if (entry?.type === "custom" && entry.customType === RUN_ENTRY)
    return runSchema.safeParse(entry.data).success ? { profile: undefined } : undefined;

  const selection = decodeSelection(entry);

  return selection && { profile: selectionRef(selection) };
}

const selectionRef = (selection: Selection | undefined): ProfileRef | undefined =>
  selection?.name === undefined ? undefined : { name: selection.name, scope: selection.scope };

const sameRef = (a: ProfileRef | undefined, b: ProfileRef | undefined) =>
  a?.name === b?.name && a?.scope === b?.scope;

function formatNoticeContent(
  details: ProfileNoticeDetails,
  description: string | undefined
): string {
  const summary = description?.trim();
  const suffix = summary ? ` (${summary})` : "";
  const tail = "The user did not send this message.";

  switch (details.kind) {
    case "switched": {
      const { from, to } = formatNoticeRefs(details.from, details.to);

      return `The active profile switched from ${from} to ${to}${suffix}. ${tail}`;
    }

    case "set":
      return `The active profile is now ${details.to.name}${suffix}. ${tail}`;

    case "cleared":
      return `The active profile was cleared (was ${details.from.name}). ${tail}`;

    case "unavailable":
      return `Profile ${details.from.name} was deactivated because it is no longer available; no profile is active. ${tail}`;
  }
}

export function latestSelection(branch: readonly SessionEntry[]): Selection | undefined {
  for (let index = branch.length - 1; index >= 0; index--) {
    const selection = decodeSelection(branch[index]);
    if (selection) return selection;
  }

  return undefined;
}

export const selectedProfile = (selection: Selection | undefined, profiles: readonly Profile[]) =>
  selection?.name === undefined
    ? undefined
    : profiles.find(({ name, scope }) => name === selection.name && scope === selection.scope);

function decodeSelection(entry: SessionEntry | undefined): Selection | undefined {
  return entry?.type === "custom" && entry.customType === SELECTION_ENTRY
    ? selectionSchema.safeParse(entry.data).data
    : undefined;
}
