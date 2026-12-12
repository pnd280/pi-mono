import path from "node:path";

import { contentText } from "@earendil-works/pi-ai";
import type { CustomMessageEntryDraft } from "@earendil-works/pi-coding-agent";
import { escapeXml } from "@pi-mono/utils/xml";
import { z } from "zod";

export const noticeType = "pi-nested-instructions.notice";

export const listingType = "pi-nested-instructions.skills";

export const absolutePathSchema = z
  .string()
  .refine(path.isAbsolute, "Expected an absolute path")
  .max(65536);

const actionSchema = z.enum(["loaded", "updated", "removed"]);

export const noticeSchema = z.strictObject({
  version: z.literal(4),
  directory: absolutePathSchema,
  path: absolutePathSchema.nullable(),
  displayPath: z.string().max(65536),
  action: actionSchema,
  messageDigest: z.string().length(64)
});

export type Notice = z.infer<typeof noticeSchema>;

export const listingSchema = z.strictObject({
  version: z.literal(1),
  directory: absolutePathSchema,
  displayPath: z.string().max(65536),
  action: actionSchema,
  skills: z
    .array(z.strictObject({ name: z.string().max(1024), description: z.string().max(65536) }))
    .max(4096),
  messageDigest: z.string().length(64)
});

export type Listing = z.infer<typeof listingSchema>;

const sender = "The user did not send this message.";

export function noticeFrame(
  displayPath: string,
  action: Notice["action"]
): { prefix: string; suffix: string } {
  if (action === "removed")
    return {
      prefix: `Pi found no instruction file in ${displayPath}, so the earlier instructions for this directory no longer apply. ${sender}`,
      suffix: ""
    };
  const directory = path.posix.dirname(displayPath);
  const reason =
    action === "loaded"
      ? `Pi loaded this file automatically because a tool call used a path in ${directory}.`
      : `Pi loaded this file automatically because the instruction files in ${directory} changed. This file replaces the earlier instructions for this directory.`;

  return {
    prefix: `${reason} ${sender}\n\n<project_instructions path="${escapeXml(displayPath)}">\n`,
    suffix: "\n</project_instructions>"
  };
}

export function listingPrefix(displayPath: string, action: Listing["action"]): string {
  switch (action) {
    case "loaded":
      return `Pi listed these skills automatically because a tool call used a path in ${displayPath}. ${sender}`;
    case "updated":
      return `Pi listed these skills automatically because the skills in ${displayPath} changed. This list replaces the earlier skill list for this directory. ${sender}`;
    case "removed":
      return `Pi no longer lists skills for ${displayPath}, so the earlier skill list for this directory no longer applies. ${sender}`;
  }
}

type NoticeMessage = Pick<CustomMessageEntryDraft, "content" | "details">;

export function decodeNotice(message: NoticeMessage): { notice: Notice | undefined; body: string } {
  const parsed = noticeSchema.safeParse(message.details);
  const notice = parsed.success ? parsed.data : undefined;
  const content = contentText(message.content);

  return { notice, body: noticeBody(content, notice) };
}

export function noticeBody(content: string, notice: Notice | undefined): string {
  const { prefix, suffix } = notice
    ? noticeFrame(notice.displayPath, notice.action)
    : { prefix: "", suffix: "" };
  const framed =
    content.length >= prefix.length + suffix.length &&
    content.startsWith(prefix) &&
    content.endsWith(suffix);

  return framed ? content.slice(prefix.length, content.length - suffix.length) : content;
}

export function listingList(content: string, listing: Listing): string {
  const prefix = listingPrefix(listing.displayPath, listing.action);

  return content.startsWith(prefix) ? content.slice(prefix.length) : content;
}
