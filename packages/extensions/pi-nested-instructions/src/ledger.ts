import path from "node:path";

import { contentText } from "@earendil-works/pi-ai";
import type { ExtensionContext, SessionBoundaryDraft } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { absolutePathSchema, digest, noticeBody, noticeSchema, noticeType } from "./notices.ts";
import type { Invocation } from "./scopes.ts";
import { listingList, listingSchema, listingType } from "./skill-listings.ts";

export const readType = "pi-nested-instructions.read";

const stampSchema = z.string().max(256).nullable();

const readSchema = z.strictObject({
  version: z.literal(1),
  path: absolutePathSchema,
  toolCallId: z.string().max(1024),
  callEntryId: z.string().max(1024),
  callDigest: z.string().length(64),
  stamp: stampSchema
});

type ReadMarker = z.infer<typeof readSchema>;

export type SessionView = {
  buildSessionProjection(): Pick<
    ReturnType<ExtensionContext["sessionManager"]["buildSessionProjection"]>,
    "entries"
  >;
  getBranch: ExtensionContext["sessionManager"]["getBranch"];
};

type Ledger = {
  markRead(
    call: Invocation,
    file: string,
    stamp: string | undefined
  ): SessionBoundaryDraft | undefined;
  wasRead(file: string): boolean;
  readUnchanged(file: string, stamp: string): boolean;
  announced(directory: string): boolean;
  delivered(directory: string): boolean;
  current(directory: string, file: string, content: string): boolean;
  directories(): string[];
  listing(directory: string): string | undefined;
  listedDirectories(): string[];
};

type Projection = ReturnType<SessionView["buildSessionProjection"]>;

function projectedTexts(projection: Projection) {
  const visible = new Map(
    projection.entries.map((entry) => [entry.sourceEntry.id, entry.messages])
  );

  return (entryId: string, messageDigest: string) =>
    visible
      .get(entryId)
      ?.flatMap((candidate) =>
        candidate.role === "custom" &&
        (typeof candidate.content === "string" ||
          (candidate.content.length === 1 && candidate.content[0]?.type === "text"))
          ? [contentText(candidate.content)]
          : []
      )
      .find((text) => digest(text) === messageDigest);
}

function visibleListings(
  branch: ReturnType<SessionView["getBranch"]>,
  projectedText: ReturnType<typeof projectedTexts>
): Map<string, string> {
  const listings = new Map<string, string>();

  for (const entry of branch) {
    if (entry.type !== "custom_message" || entry.customType !== listingType) continue;
    const parsed = listingSchema.safeParse(entry.details);
    if (!parsed.success) continue;
    const content = projectedText(entry.id, parsed.data.messageDigest);
    if (content !== undefined)
      listings.set(parsed.data.directory, listingList(content, parsed.data));
  }

  return listings;
}

export function ledger(session: SessionView): Ledger {
  const projection = session.buildSessionProjection();
  const projectedText = projectedTexts(projection);
  const branch = session.getBranch();
  const listings = visibleListings(branch, projectedText);
  const reads = new Map<string, ReadMarker>();
  const scopes = new Map<string, { path: string | null; body: string }>();
  const visibleCalls = new Map<string, { name: string; arguments: unknown }>();
  const digests = new WeakMap<object, string>();

  const callDigest = (part: object) => {
    let value = digests.get(part);

    if (value === undefined) {
      value = digest(JSON.stringify(part));
      digests.set(part, value);
    }

    return value;
  };

  for (const entry of projection.entries) {
    for (const message of entry.messages) {
      if (message.role !== "assistant") continue;

      for (const part of message.content) {
        if (part.type !== "toolCall") continue;
        visibleCalls.set(JSON.stringify([entry.sourceEntry.id, part.id]), part);
      }
    }
  }

  for (const entry of branch) {
    if (entry.type === "custom" && entry.customType === readType) {
      const parsed = readSchema.safeParse(entry.data);
      if (!parsed.success) continue;
      const marker = parsed.data;
      const call = visibleCalls.get(JSON.stringify([marker.callEntryId, marker.toolCallId]));
      if (call && callDigest(call) === marker.callDigest) reads.set(marker.path, marker);
    } else if (entry.type === "custom_message" && entry.customType === noticeType) {
      const parsed = noticeSchema.safeParse(entry.details);
      if (!parsed.success) continue;
      const notice = parsed.data;
      const content = projectedText(entry.id, notice.messageDigest);
      if (content === undefined) continue;
      scopes.set(notice.directory, { path: notice.path, body: noticeBody(content, notice) });

      if (notice.action !== "loaded") {
        for (const file of reads.keys())
          if (path.dirname(file) === notice.directory) reads.delete(file);
      }
    }
  }

  return {
    markRead(call, file, stamp) {
      if (!call.callEntryId) return undefined;
      const origin = visibleCalls.get(JSON.stringify([call.callEntryId, call.toolCallId]));
      if (
        !origin ||
        origin.name !== call.toolName ||
        JSON.stringify(origin.arguments) !== JSON.stringify(call.input)
      )
        return undefined;
      const marker = readSchema.safeParse({
        version: 1,
        path: file,
        toolCallId: call.toolCallId,
        callEntryId: call.callEntryId,
        callDigest: callDigest(origin),
        stamp: stamp ?? null
      });
      if (!marker.success) return undefined;
      reads.set(file, marker.data);

      return { type: "custom", customType: readType, data: marker.data };
    },
    wasRead: (file) => reads.has(file),
    readUnchanged: (file, stamp) => reads.get(file)?.stamp === stamp,
    announced: (directory) => Boolean(scopes.get(directory)?.path),
    delivered(directory) {
      return (
        Boolean(scopes.get(directory)?.path) ||
        [...reads.values()].some(
          (marker) => marker.stamp !== null && path.dirname(marker.path) === directory
        )
      );
    },
    current(directory, file, content) {
      const previous = scopes.get(directory);

      return previous?.path === file && previous.body === content;
    },
    directories: () => [...scopes.keys(), ...[...reads.keys()].map((file) => path.dirname(file))],
    listing: (directory) => listings.get(directory),
    listedDirectories: () => [...listings.keys()]
  };
}
