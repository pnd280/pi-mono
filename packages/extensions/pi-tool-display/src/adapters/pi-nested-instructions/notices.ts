import { noticeSchema, noticeType } from "pi-nested-instructions/notices";
import { listingSchema, listingType } from "pi-nested-instructions/skill-listings";

import type { SummaryNotice } from "../../contracts.ts";
import { record } from "../../values.ts";

export function nestedMessage(
  message: unknown
): { summary: SummaryNotice | undefined } | undefined {
  const value = record(message);
  if (value.role !== "custom") return undefined;
  if (value.customType === noticeType) return { summary: noticeSummary(value.details) };
  if (value.customType === listingType) return { summary: listingSummary(value.details) };

  return undefined;
}

function noticeSummary(details: unknown): SummaryNotice | undefined {
  const notice = noticeSchema.safeParse(details).data;
  if (!notice) return undefined;
  const removed = notice.action === "removed";
  const one = removed
    ? "removed instructions from {n} dir"
    : `${notice.action} {n} instruction file`;

  return {
    category: { id: `pi-nested-instructions:${notice.action}`, count: { one, other: `${one}s` } },
    identity: removed ? notice.directory : (notice.path ?? notice.directory)
  };
}

const listingCounts = {
  loaded: "listed skills in {n}",
  updated: "updated skills in {n}",
  removed: "removed skills from {n}"
};

function listingSummary(details: unknown): SummaryNotice | undefined {
  const listing = listingSchema.safeParse(details).data;
  if (!listing) return undefined;
  const count = listingCounts[listing.action];

  return {
    category: {
      id: `pi-nested-instructions:skills-${listing.action}`,
      count: { one: `${count} dir`, other: `${count} dirs` }
    },
    identity: listing.directory
  };
}
