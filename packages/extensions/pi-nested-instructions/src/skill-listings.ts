import {
  formatSkillsForPrompt,
  loadSkillsFromDir,
  type CustomMessageEntryDraft
} from "@earendil-works/pi-coding-agent";
import { relativeDisplayPath } from "@pi-mono/utils/paths";
import { z } from "zod";

import { absolutePathSchema, digest, sender } from "./notices.ts";

export const listingType = "pi-nested-instructions.skills";

export const listingSchema = z.strictObject({
  version: z.literal(1),
  directory: absolutePathSchema,
  displayPath: z.string().max(65536),
  action: z.enum(["loaded", "updated", "removed"]),
  skills: z
    .array(z.strictObject({ name: z.string().max(1024), description: z.string().max(65536) }))
    .max(4096),
  messageDigest: z.string().length(64)
});

export type Listing = z.infer<typeof listingSchema>;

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

function listingPrefix(displayPath: string, action: Listing["action"]): string {
  switch (action) {
    case "loaded":
      return `Pi listed these skills automatically because a tool call used a path in ${displayPath}. ${sender}`;
    case "updated":
      return `Pi listed these skills automatically because the skills in ${displayPath} changed. This list replaces the earlier skill list for this directory. ${sender}`;
    case "removed":
      return `Pi no longer lists skills for ${displayPath}, so the earlier skill list for this directory no longer applies. ${sender}`;
  }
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

export function listingList(content: string, listing: Listing): string {
  const prefix = listingPrefix(listing.displayPath, listing.action);

  return content.startsWith(prefix) ? content.slice(prefix.length) : content;
}
