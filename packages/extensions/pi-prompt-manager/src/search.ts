import { setImmediate } from "node:timers/promises";

import { displayText, sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";

import type { Occurrence, Snapshot } from "./model.ts";

export type SearchItem = {
  occurrence: Occurrence;
  display: string;
  normalized: string;
  summary: string;
  time: number | undefined;
};

type SearchQuery = { phrase: string; terms: readonly string[] };

type SearchRank = { category: number; score: number };

type Steps<T> = Generator<void, T, void>;

const chunkSize = 64 * 1024;
const cancelled = new Error("Search cancelled");

function collapseWhitespace(text: string): string {
  return /(?:\s{2}|[^\S ])/u.test(text) ? text.replace(/\s+/gu, " ") : text;
}

function* normalizeSearch(text: string): Steps<string> {
  if (text.length < chunkSize * 2) return collapseWhitespace(text).trim().toLowerCase();
  const parts: string[] = [];
  let previousSpace = false;

  for (let start = 0; start < text.length; start += chunkSize) {
    yield;
    let part = collapseWhitespace(text.slice(start, start + chunkSize));
    if (previousSpace && part.startsWith(" ")) part = part.slice(1);
    if (part) previousSpace = part.endsWith(" ");
    parts.push(part);
  }

  return parts.join("").trim().toLowerCase();
}

async function runSteps<T>(steps: Steps<T>, check: () => void): Promise<T> {
  check();
  let next = steps.next();

  while (!next.done) {
    await setImmediate();
    check();
    next = steps.next();
  }

  return next.value;
}

function* find(text: string, query: string): Steps<boolean> {
  const prefixes = new Uint32Array(query.length);
  let matched = 0;

  for (let index = 1; index < query.length; index++) {
    if (index % chunkSize === 0) yield;
    while (matched > 0 && query[index] !== query[matched]) matched = prefixes[matched - 1] ?? 0;
    if (query[index] === query[matched]) matched++;
    prefixes[index] = matched;
  }

  matched = 0;

  for (let index = 0; index < text.length; index++) {
    if (index % chunkSize === 0) yield;
    while (matched > 0 && text[index] !== query[matched]) matched = prefixes[matched - 1] ?? 0;
    if (text[index] === query[matched]) matched++;

    if (matched === query.length) return true;
  }

  return false;
}

function* contains(text: string, query: string): Steps<boolean> {
  if (!query) return true;
  if (query.length > text.length) return false;
  if (query.length > chunkSize) return yield* find(text, query);

  for (let start = 0; start < text.length; start += chunkSize) {
    if (start > 0) yield;
    if (text.slice(start, start + chunkSize + query.length - 1).includes(query)) return true;
  }

  return false;
}

function isBoundary(text: string, index: number): boolean {
  return index === 0 || /[\s\-_./:]/.test(text.charAt(index - 1));
}

class Budget {
  private spent = 0;

  *spend(work: number): Steps<void> {
    this.spent += work;
    if (this.spent < chunkSize) return;
    this.spent = 0;
    yield;
  }
}

function* scorePositions(
  text: string,
  positions: readonly number[],
  budget: Budget
): Steps<number> {
  let score = 0;
  let lastMatchIndex = -1;
  let consecutiveMatches = 0;

  for (const [offset, index] of positions.entries()) {
    if (offset > 0 && offset % chunkSize === 0) yield;

    if (lastMatchIndex === index - 1) {
      consecutiveMatches++;
      score -= consecutiveMatches * 5;
    } else {
      consecutiveMatches = 0;
      if (lastMatchIndex >= 0) score += (index - lastMatchIndex - 1) * 2;
    }

    if (isBoundary(text, index)) score -= 10;
    score += index * 0.1;
    lastMatchIndex = index;
  }

  yield* budget.spend(positions.length);

  return score;
}

function* alignFrom(
  text: string,
  characters: readonly string[],
  start: number,
  positions: number[],
  budget: Budget
): Steps<boolean> {
  let next = start;

  for (const [queryIndex, character] of characters.entries()) {
    const previous = positions[queryIndex];
    if (previous !== undefined && previous >= next) return true;
    const index = text.indexOf(character, next);
    yield* budget.spend((index === -1 ? text.length : index) - next + 1);
    if (index === -1) return false;
    positions[queryIndex] = index;
    next = index + 1;
  }

  return true;
}

function* fuzzyScore(text: string, query: string): Steps<number | undefined> {
  if (!query) return 0;
  if (query.length > text.length) return undefined;
  const budget = new Budget();
  const characters = Array.from(query);
  const positions: number[] = [];
  if (!(yield* alignFrom(text, characters, 0, positions, budget))) return undefined;
  let score = yield* scorePositions(text, positions, budget);
  const anchor = /^(?:[a-z]{2,}|[0-9]{2,})/u.exec(query)?.[0] ?? query;

  for (
    let start = text.indexOf(anchor, (positions[0] ?? 0) + 1);
    start !== -1;
    start = text.indexOf(anchor, start + 1)
  ) {
    if (!(yield* alignFrom(text, characters, start, positions, budget))) break;
    score = Math.min(score, yield* scorePositions(text, positions, budget));
  }

  return query === text ? score - 100 : score;
}

function* fuzzy(text: string, query: string): Steps<number | undefined> {
  const primary = yield* fuzzyScore(text, query);
  const parts = /^([a-z]+)([0-9]+)$/u.exec(query) ?? /^([0-9]+)([a-z]+)$/u.exec(query);
  if (!parts) return primary;
  const swapped = yield* fuzzyScore(text, `${parts[2]}${parts[1]}`);
  if (swapped === undefined) return primary;

  return primary !== undefined && primary <= swapped + 5 ? primary : swapped + 5;
}

function* everyTerm(
  normalized: string,
  terms: readonly string[],
  match: (term: string) => Steps<number | undefined>
): Steps<number | undefined> {
  let score = 0;
  let scanned = 0;

  for (const term of terms) {
    if (scanned > 0 && scanned + normalized.length > chunkSize) {
      yield;
      scanned = 0;
    }

    const result = yield* match(term);
    scanned += normalized.length;
    if (result === undefined) return undefined;
    score += result;
  }

  return score;
}

function* rankText(
  normalized: string,
  { phrase, terms }: SearchQuery
): Steps<SearchRank | undefined> {
  if (yield* contains(normalized, phrase)) return { category: 0, score: 0 };
  const literal = yield* everyTerm(normalized, terms, function* (term) {
    return (yield* contains(normalized, term)) ? 0 : undefined;
  });
  if (literal !== undefined) return { category: 1, score: 0 };
  const score = yield* everyTerm(normalized, terms, (term) => fuzzy(normalized, term));

  return score === undefined ? undefined : { category: 2, score };
}

export async function searchText<T extends { normalized: string }>(
  items: T[],
  query: string,
  current = () => true
): Promise<T[]> {
  const check = () => {
    if (!current()) throw cancelled;
  };

  try {
    await setImmediate();
    check();
    const phrase = await runSteps(normalizeSearch(query), check);
    if (!phrase) return items;
    const prepared: SearchQuery = { phrase, terms: phrase.split(" ") };
    const matches: (SearchRank & { item: T })[] = [];
    let characters = 0;

    for (const [index, item] of items.entries()) {
      if (index % 16 === 0 || characters >= 256 * 1024) {
        await setImmediate();
        check();
        characters = 0;
      }

      const rank = await runSteps(rankText(item.normalized, prepared), check);
      characters += item.normalized.length;
      if (rank) matches.push({ item, ...rank });
    }

    matches.sort((a, b) => a.category - b.category || a.score - b.score);

    return matches.map((match) => match.item);
  } catch (error) {
    if (error === cancelled) return [];
    throw error;
  }
}

export function initialHistoryQuery(text: string): string {
  if (text.length >= 200 || /[\r\n\u2028\u2029]/u.test(text) || Array.from(text).length >= 100)
    return "";

  return displayText(text.trim());
}

export async function prepareItems(
  snapshot: Snapshot,
  signal?: AbortSignal
): Promise<SearchItem[]> {
  signal?.throwIfAborted();
  const seen = snapshot.collection === "history" ? new Set<string>() : undefined;
  const items: SearchItem[] = [];

  for (const [index, occurrence] of snapshot.entries.entries()) {
    if (index % 16 === 0) await setImmediate();
    signal?.throwIfAborted();

    if (seen) {
      const equality = occurrence.source.text.trim();
      if (seen.has(equality)) continue;
      seen.add(equality);
    }

    const display = displayText(occurrence.source.text);
    const rawTime = occurrence.source.recordedAt;
    const time = typeof rawTime === "string" ? Date.parse(rawTime) : Number.NaN;
    items.push({
      occurrence,
      display,
      normalized: await runSteps(normalizeSearch(display), () => signal?.throwIfAborted()),
      summary: sliceTerminalText(display, 0, 512).text.replace(/\s+/gu, " ").trim(),
      time: Number.isFinite(time) ? time : undefined
    });
  }

  return items;
}
