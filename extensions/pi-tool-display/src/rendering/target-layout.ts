import { visibleWidth } from "@earendil-works/pi-tui";
import { sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";

import type { InvocationPart } from "../contracts.ts";
import { invocationPartText } from "../invocation.ts";
import type { DisplayTheme } from "./types.ts";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MAX_TARGET_CHARACTERS = 16 * 1024;

function boundedTarget(text: string, maximum: number): string {
  if (text.length <= maximum) return text;
  const half = Math.floor(maximum / 2);
  const tail = graphemes.segment(text).containing(text.length - half);
  const tailStart = tail ? tail.index + tail.segment.length : text.length;

  return `${sliceTerminalText(text, 0, half).text}…${text.slice(tailStart)}`;
}

type TargetOptions = { width: number; theme: Pick<DisplayTheme, "fg">; expanded: boolean };

export function targetRows(
  parts: readonly InvocationPart[],
  options: TargetOptions & { cwd: string; relativeTo?: string }
): string[] | undefined {
  const [target, ...rest] = parts;
  if (target?.kind !== "path") return undefined;
  const { cwd } = options;
  let range = "";
  let annotation = "";

  for (const [index, part] of rest.entries()) {
    if (part.kind === "range" && index === 0) range = invocationPartText(part, cwd);
    else if (part.kind === "annotation") annotation += invocationPartText(part, cwd);
    else return undefined;
  }

  return pathRows(invocationPartText(target, cwd, options.relativeTo), options, range, annotation);
}

export function pathRows(
  target: string,
  options: TargetOptions,
  range = "",
  annotation = ""
): string[] | undefined {
  const { width, theme } = options;
  if (width < 4) return undefined;
  const maximum = options.expanded ? Infinity : MAX_TARGET_CHARACTERS;
  const suffix = boundedTarget(range, maximum / 4);
  let note = boundedTarget(annotation, maximum / 4);
  const path = boundedTarget(target, maximum - suffix.length - note.length);
  const separator = path.lastIndexOf("/") + 1;
  const directory = path.slice(0, separator);
  const basename = path.slice(separator);
  const rows: string[] = [];
  let row = "";
  let used = 0;

  const flush = () => {
    if (row) rows.push(row);
    row = "";
    used = 0;
  };

  const put = (text: string, color: "dim" | "text") => {
    const size = visibleWidth(text);
    if (used + size > width) flush();
    if (size > width) return;
    row += theme.fg(color, text);
    used += size;
  };

  const appendLine = (text: string, color: "dim" | "text") => {
    if (!text) return;
    const chunks =
      visibleWidth(text) <= width ? [text] : (text.match(/[^\s_-]*[\s_-]|[^\s_-]+$/gu) ?? []);

    for (const chunk of chunks) {
      if (visibleWidth(chunk) <= width) put(chunk, color);
      else for (const { segment } of graphemes.segment(chunk)) put(segment, color);
    }
  };

  const append = (text: string, color: "dim" | "text") => {
    for (const [index, line] of text.split("\n").entries()) {
      if (index > 0) {
        rows.push(row);
        row = "";
        used = 0;
      }

      appendLine(line, color);
    }
  };

  const appendWithRange = (text: string, tail = suffix) => {
    if (used + visibleWidth(text + tail) > width) flush();
    append(text, "text");
    append(tail, "dim");
  };

  for (const component of directory.match(/[^/]*\//gu) ?? []) append(component, "text");
  const tailStart =
    Math.max(basename.lastIndexOf("-"), basename.lastIndexOf("_"), basename.lastIndexOf(" ")) + 1;

  if (note && visibleWidth(basename + suffix + note) <= width) {
    appendWithRange(basename, suffix + note);
    note = "";
  } else if (visibleWidth(basename + suffix) <= width) appendWithRange(basename);
  else if (visibleWidth(basename.slice(tailStart) + suffix) <= width) {
    append(basename.slice(0, tailStart), "text");
    appendWithRange(basename.slice(tailStart));
  } else {
    append(basename, "text");
    append(suffix, "dim");
  }

  if (note && used + visibleWidth(note) > width) {
    flush();
    note = note.trimStart();
  }

  append(note, "dim");
  flush();

  return rows;
}
