import { createHash } from "node:crypto";

import {
  formatSkillsForPrompt,
  loadSkillsFromDir,
  type CustomMessageEntryDraft
} from "@earendil-works/pi-coding-agent";
import { relativeDisplayPath } from "@pi-mono/utils/paths";

import {
  listingPrefix,
  listingSchema,
  listingType,
  noticeFrame,
  noticeType,
  type Listing,
  type Notice
} from "./messages.ts";

export function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

type NoticeChange =
  | { action: "loaded" | "updated"; path: string; content: string }
  | { action: "removed" };

export function noticeEntry(
  directory: string,
  change: NoticeChange,
  cwd: string
): CustomMessageEntryDraft {
  const file = change.action === "removed" ? undefined : change;
  const displayPath = relativeDisplayPath(file?.path ?? directory, cwd);
  const { prefix, suffix } = noticeFrame(displayPath, change.action);
  const content = prefix + (file?.content ?? "") + suffix;
  const details: Notice = {
    version: 4,
    directory,
    path: file?.path ?? null,
    displayPath,
    action: change.action,
    messageDigest: digest(content)
  };

  return { type: "custom_message", customType: noticeType, content, display: true, details };
}

type ListedSkills = { skills: Listing["skills"]; list: string };

export function listSkills(folders: readonly string[]): ListedSkills {
  const skills = folders.flatMap((dir) => loadSkillsFromDir({ dir, source: "project" }).skills);

  return {
    skills: skills
      .filter((skill) => !skill.disableModelInvocation)
      .map(({ name, description }) => ({ name, description })),
    list: formatSkillsForPrompt(skills, "indirect")
  };
}

type ListingChange = ({ action: "loaded" | "updated" } & ListedSkills) | { action: "removed" };

export function listingEntry(
  directory: string,
  change: ListingChange,
  cwd: string
): CustomMessageEntryDraft | undefined {
  const listed = change.action === "removed" ? undefined : change;
  const displayPath = relativeDisplayPath(directory, cwd);
  const content = listingPrefix(displayPath, change.action) + (listed?.list ?? "");
  const details = listingSchema.safeParse({
    version: 1,
    directory,
    displayPath,
    action: change.action,
    skills: listed?.skills ?? [],
    messageDigest: digest(content)
  });
  if (!details.success) return undefined;

  return {
    type: "custom_message",
    customType: listingType,
    content,
    display: true,
    details: details.data
  };
}
