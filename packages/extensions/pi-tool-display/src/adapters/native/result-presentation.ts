import type { CodeSelectionRange } from "@pi-mono/libs/tui/components/code-highlight";
import { z } from "zod";

import type {
  BorrowedToolResult,
  DisplayNotice,
  ResultTextContext,
  ResultTextPart
} from "../../contracts.ts";
import { record } from "../../values.ts";
import type { NativeToolName } from "./index.ts";

const part = (text: string, kind: ResultTextPart["kind"] = "output"): ResultTextPart => ({
  text,
  kind
});

export function nativeImageCaption(text: string): { mimeType: string; tail: string } | undefined {
  const match = /^Read image file \[([^\n\]]+)\]/.exec(text);
  const mimeType = match?.[1];

  return match && mimeType !== undefined
    ? { mimeType, tail: text.slice(match[0].length) }
    : undefined;
}

const imageOmissionNotes = new Set([
  "[Image omitted: could not be converted to a supported inline image format.]",
  "[Image omitted: could not be resized below the inline image size limit.]"
]);

function nativeImageWarnings(caption: { tail: string } | undefined, hasImages: boolean): string[] {
  if (!caption?.tail.startsWith("\n")) return [];
  const notes = caption.tail.slice(1).split("\n");
  if (!hasImages && (notes.length !== 1 || !imageOmissionNotes.has(notes[0] ?? ""))) return [];

  return notes.filter((note) => imageOmissionNotes.has(note));
}

const readNumber = String.raw`-?\d+(?:\.\d+)?(?:e[+-]?\d+)?`;
const shellTrailer =
  /(?:^|\n\n)(\[Showing (?:lines \d+-\d+ of \d+(?: \([\d.]+[KMG]?B limit\))?|last [\d.]+[KMG]?B of line \d+ \(line is [\d.]+[KMG]?B\))\. (?:Full output|Could not save the full output): [^\n]+\])$/;
const searchTrailer =
  /(?:^|\n\n)(\[(?:\d+ (?:matches|results|entries) limit reached\.?|[\d.]+[KMG]?B limit reached|Some lines truncated to \d+ chars\.)[^\n]*\])$/;
const trailers: Partial<Record<NativeToolName, RegExp>> = {
  bash: shellTrailer,
  powershell: shellTrailer,
  read: new RegExp(
    String.raw`(?:^|\n\n)(\[(?:Showing lines ${readNumber}-${readNumber} of \d+(?: \([\d.]+[KMG]?B limit\))?\. Use offset=${readNumber} to continue\.|${readNumber} more lines in file\. Use offset=${readNumber} to continue\.|Line \d+ is [\d.]+[KMG]?B, exceeds [\d.]+[KMG]?B limit\. Use bash: sed -n '\d+p' [\s\S]+ \| head -c \d+)\])$`
  ),
  grep: searchTrailer,
  find: searchTrailer,
  ls: searchTrailer
};
const emptyOutputs: Partial<Record<NativeToolName, string>> = {
  bash: "(no output)",
  powershell: "(no output)",
  ls: "(empty directory)",
  find: "No files found matching pattern",
  grep: "No matches found"
};

function splitTrailer(text: string, pattern: RegExp | undefined) {
  const match = pattern?.exec(text);
  const notice = match?.[1];
  if (!match || notice === undefined) return undefined;

  return {
    content: text.slice(0, match.index),
    separator: match[0].slice(0, -notice.length),
    notice
  };
}

export function nativeReadDiagnostics(result: BorrowedToolResult): DisplayNotice[] {
  const hasImages = result.content.some((block) => block.type === "image");

  return result.content.flatMap((block) => {
    if (block.type !== "text") return [];
    const { text } = block;
    const trailer = splitTrailer(text, trailers.read);
    const caption = nativeImageCaption(trailer?.content ?? text);

    return [...nativeImageWarnings(caption, hasImages), ...(trailer ? [trailer.notice] : [])].map(
      (text) => ({ kind: "warning" as const, text })
    );
  });
}

export function nativeResultParts(
  name: NativeToolName,
  text: string,
  input: unknown,
  context: ResultTextContext,
  highlight?: (source: string) => readonly CodeSelectionRange[]
): ResultTextPart[] {
  if (context.isPartial) return [part(text)];
  const compactCancellation = context.isCancelled && !context.expanded;
  if (
    compactCancellation &&
    ["Operation aborted", "Tool execution was cancelled before completion."].includes(text)
  )
    return [];
  const suffix: ResultTextPart[] = [];
  if ((name === "bash" || name === "powershell") && context.isError) {
    const status = splitTrailer(
      text,
      /(?:^|\n\n)(Command exited with code -?\d+|Command aborted|Command timed out after [\d.e+-]+ seconds(?:\. The shell exited with code -?\d+ after [\d.e+-]+ seconds, but background processes it started kept writing output until the timeout\.)?)$/
    );
    if (!status) return [part(text, "error")];
    text = status.content;
    if (!compactCancellation || status.notice !== "Command aborted")
      suffix.push(part(status.separator), part(status.notice, "error"));
    else if (["", "(no output)"].includes(text)) return [];
  } else if (context.isError) return [part(text, "error")];

  const trailer = splitTrailer(text, trailers[name]);

  if (trailer) {
    text = trailer.content;
    suffix.unshift(part(trailer.separator), part(trailer.notice, "warning"));
  }

  return [...nativeContentParts(name, text, record(input), context, highlight), ...suffix];
}

function nativeContentParts(
  name: NativeToolName,
  text: string,
  args: Record<string, unknown>,
  context: ResultTextContext,
  highlight: ((source: string) => readonly CodeSelectionRange[]) | undefined
): ResultTextPart[] {
  if (name === "read") {
    const image = nativeImageCaption(text);
    const warnings = nativeImageWarnings(image, context.hasImages === true);
    if (image && (context.hasImages || warnings.length))
      return [
        part("Read image file [", "annotation"),
        part(image.mimeType, "value"),
        part("]", "annotation"),
        ...image.tail
          .split(/(\n)/)
          .map((text) => part(text, warnings.includes(text) ? "warning" : "annotation"))
      ];
    if (highlight) return [{ ...part(text), selection: highlight(text) }];
  }

  if (text === emptyOutputs[name]) return [part(text, "annotation")];
  const path = typeof args.path === "string" ? args.path : "";
  let confirmation: string | undefined;
  if (name === "write") confirmation = "Successfully wrote to ";
  else if (name === "edit" && Array.isArray(args.edits))
    confirmation = `Successfully replaced ${args.edits.length} block(s) in `;
  if (confirmation && text === `${confirmation}${path}${name === "edit" ? "." : ""}`)
    return [
      part(confirmation, "annotation"),
      part(path, "value"),
      ...(name === "edit" ? [part(".", "annotation")] : [])
    ];

  return [part(text)];
}

const noticesSchema = z.object({
  truncation: z.object({ truncated: z.boolean().optional() }).optional(),
  fullOutputPath: z.string().optional(),
  fullOutputError: z.string().optional(),
  matchLimitReached: z.number().optional(),
  resultLimitReached: z.number().optional(),
  entryLimitReached: z.number().optional(),
  linesTruncated: z.boolean().optional(),
  imageUnsupportedByModel: z.string().optional()
});

export function nativeResultNotices(details: unknown, expanded: boolean): DisplayNotice[] {
  const data = noticesSchema.safeParse(details).data;
  if (!data) return [];
  const notices: DisplayNotice[] = [];
  const warning = (text: string) => notices.push({ kind: "warning", text });
  if (data.truncation?.truncated && !expanded)
    warning("Tool output truncated by pi; expand to inspect retained output.");

  if (data.fullOutputPath !== undefined)
    notices.push({ kind: "reference", label: "Saved output", value: data.fullOutputPath });
  else if (data.fullOutputError !== undefined && !expanded)
    warning(`Full output could not be saved: ${data.fullOutputError}`);

  if (data.matchLimitReached !== undefined) warning("Match limit reached.");
  if (data.resultLimitReached !== undefined) warning("Result limit reached.");
  if (data.entryLimitReached !== undefined) warning("Entry limit reached.");
  if (data.linesTruncated === true) warning("Long result lines truncated by pi.");
  if (data.imageUnsupportedByModel !== undefined)
    warning(
      `${data.imageUnsupportedByModel} does not support images; it saw a placeholder instead.`
    );

  return notices;
}
