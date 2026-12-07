import { contentText } from "@earendil-works/pi-ai";
import {
  getMarkdownTheme,
  type MessageRenderer,
  type MessageRenderOptions,
  type Theme
} from "@earendil-works/pi-coding-agent";
import {
  Markdown,
  MouseRegion,
  Text,
  type Component,
  truncateToWidth,
  visibleWidth
} from "@earendil-works/pi-tui";
import { renderTree } from "@pi-mono/libs/tui/components/tree";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import { displayText } from "@pi-mono/libs/tui/terminal-text";
import { wrapHangingRows } from "@pi-mono/libs/tui/text-budget";
import { decodeNotice } from "pi-nested-instructions/notices";
import { listingSchema } from "pi-nested-instructions/skill-listings";

import { continuation } from "./format.ts";
import { modifierHeld } from "./mouse.ts";
import { pathRows } from "./target-layout.ts";

type CardMessage = Parameters<MessageRenderer>[0];

type CardTheme = Pick<Theme, "fg" | "bold">;

const instructionWording = {
  loaded: ["Loaded instructions", ""],
  updated: ["Updated instructions", "Replaces the earlier instructions for this directory."],
  removed: ["Removed instructions", "The earlier instructions for this directory no longer apply."]
} as const;
const listingWording = {
  loaded: ["Listed skills", ""],
  updated: ["Updated skills", "Replaces the earlier skill list for this directory."],
  removed: ["Removed skills", "The earlier skill list for this directory no longer applies."]
} as const;

type Card = {
  label: string;
  target: string | undefined;
  explanation: string;
  parts: readonly Component[];
};

function instructionCard(message: CardMessage, theme: CardTheme): Card {
  const { notice, body } = decodeNotice(message);
  const [label, explanation] = notice
    ? instructionWording[notice.action]
    : ["Nested instructions", ""];
  const empty: Component[] =
    notice?.action === "removed"
      ? []
      : [
          {
            render: (width) =>
              new Text(theme.fg("dim", "Empty instruction file."), 0, 0).render(width),
            invalidate() {}
          }
        ];

  return {
    label,
    target: notice?.displayPath,
    explanation,
    parts: body ? [new Markdown(displayText(body), 0, 0, getMarkdownTheme())] : empty
  };
}

function listingCard(message: CardMessage, theme: CardTheme): Card {
  const parsed = listingSchema.safeParse(message.details);
  if (!parsed.success)
    return {
      label: "Nested skills",
      target: undefined,
      explanation: "",
      parts: [new Text(theme.fg("text", displayText(contentText(message.content))), 0, 0)]
    };
  const { action, displayPath, skills } = parsed.data;
  const [label, explanation] = listingWording[action];

  return {
    label: action === "removed" ? label : `${label} (${skills.length})`,
    target: displayPath,
    explanation,
    parts: skills.map(
      ({ name, description }) =>
        new Text(
          `${theme.bold(displayText(name))} ${theme.fg("dim", displayText(description))}`,
          0,
          0
        )
    )
  };
}

function headerRows(
  { label, target }: Card,
  width: number,
  expanded: boolean,
  hasChildren: boolean,
  theme: CardTheme
): string[] {
  const marker = expanded ? TUI_GLYPHS.expanded : TUI_GLYPHS.bullet;
  const title = `${theme.fg("accent", marker)} ${theme.fg("accent", theme.bold(label))}`;
  const [first = "", ...wrapped] = wrapHangingRows(title, width, Math.max(1, width - 4));
  if (!target) return [first, ...continuation(wrapped, { width, theme }, hasChildren)];
  const indent = visibleWidth(title) + 1;
  const path = displayText(target);
  const inline = pathRows(path, { width: width - indent, theme, expanded });
  if (inline)
    return [
      `${title} ${inline[0] ?? ""}`,
      ...continuation(
        inline.slice(1).map((row) => " ".repeat(Math.max(0, indent - 4)) + row),
        { width, theme },
        hasChildren
      )
    ];
  const rows =
    pathRows(path, { width: width - 4, theme, expanded }) ??
    new Text(theme.fg("text", path), 0, 0).render(Math.max(1, width - 4));

  return [first, ...continuation([...wrapped, ...rows], { width, theme }, hasChildren)];
}

export const createNoticeRenderer = () => createCardRenderer(instructionCard);

export const createListingRenderer = () => createCardRenderer(listingCard);

function createCardRenderer(describe: (message: CardMessage, theme: CardTheme) => Card) {
  const states = new WeakMap<CardMessage, { expanded: boolean; globalExpanded: boolean }>();

  return function renderCard(
    message: CardMessage,
    { expanded }: MessageRenderOptions,
    theme: CardTheme
  ) {
    const card = describe(message, theme);
    const previous = states.get(message);
    const expansion =
      previous?.globalExpanded === expanded ? previous : { expanded, globalExpanded: expanded };
    states.set(message, expansion);
    let headerHeight = 0;

    return new MouseRegion(
      {
        render(width) {
          const innerWidth = Math.max(1, width - 4);
          const children = expansion.expanded
            ? card.parts.map((part) => ({ rows: part.render(innerWidth) }))
            : [];
          const hasChildren = children.some((item) => item.rows.length > 0);
          const lines = headerRows(card, width, expansion.expanded, hasChildren, theme);
          headerHeight = lines.length;

          if (expansion.expanded && card.explanation)
            lines.push(
              ...continuation(
                new Text(theme.fg("dim", card.explanation), 0, 0).render(innerWidth),
                { width, theme },
                hasChildren
              )
            );

          lines.push(
            ...renderTree(children, { width, indent: 2, style: (text) => theme.fg("dim", text) })
          );

          return lines.map((line) => truncateToWidth(line, width, ""));
        },
        invalidate() {
          for (const part of card.parts) part.invalidate();
        }
      },
      (event) => {
        if (
          event.type !== "click" ||
          event.button !== "left" ||
          modifierHeld(event) ||
          event.y >= headerHeight
        )
          return;
        expansion.expanded = !expansion.expanded;

        return { handled: true };
      }
    );
  };
}
