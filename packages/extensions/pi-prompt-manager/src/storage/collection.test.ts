import { expect, it } from "vite-plus/test";

import type { Document, Occurrence } from "../model.ts";
import { documentedLimits as limits, encode, entry, recordedAt } from "../test-fixture.ts";
import { readCollection, updateCollection } from "./collection.ts";

const scope = { collection: "drafts", cwd: "/fixture", retention: 250 } as const;
const add = (text: string) => ({ kind: "add" as const, text, recordedAt });
const rawDocument = (entries: Document["entries"], extra = {}) =>
  Buffer.from(encode({ version: 1, cwd: scope.cwd, entries, ...extra }));

const id = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const rawText = (text: string) => Buffer.from(text);
const reformat = (text: string) => JSON.stringify(JSON.parse(text), null, 2) + "\n";
const document = (entries: unknown[], metadata = "") =>
  `{"version":1,"cwd":"/fixture",${metadata}"entries":${JSON.stringify(entries)}}`;
const deletion = (raw: Buffer, target: Occurrence) =>
  updateCollection({ ...scope, raw, operation: { kind: "delete", target } });

it("deletes only a unique unchanged occurrence and keeps unrelated own __proto__ metadata", () => {
  const target = { id, text: "same", recordedAt };
  const absent = { id, text: "same" };
  const inserted = entry("other", Object.fromEntries([["__proto__", { kept: true }]]));
  const metadata = '"__proto__":{"kept":true},';
  const selected = readCollection({ ...scope, raw: rawText(document([target])) }).entries[0]!;

  const result = deletion(rawText(document([inserted, target], metadata)), selected);

  if (result.status !== "replace") throw new Error("Deletion did not replace the collection.");
  expect(result.content).toBe(reformat(document([inserted], metadata)));
  for (const entries of [
    [inserted],
    [{ ...target, text: "changed" }],
    [{ ...target, recordedAt: null }],
    [target, { ...target }],
    [target, { ...target, id: id.toUpperCase() }]
  ])
    expect(() => deletion(rawText(document(entries)), selected)).toThrow("deletion refused");
  const unstamped = readCollection({ ...scope, raw: rawText(document([absent])) }).entries[0]!;
  expect(() => deletion(rawText(document([{ ...absent, recordedAt: null }])), unstamped)).toThrow(
    "changed"
  );

  for (const duplicate of [target, { ...target, id: id.toUpperCase() }]) {
    const snapshot = readCollection({ ...scope, raw: rawText(document([target, duplicate])) });
    expect(snapshot.entries.map((occurrence) => occurrence.identity)).toEqual([
      "ambiguous",
      "ambiguous"
    ]);
    expect(() => deletion(rawText(document([target, duplicate])), snapshot.entries[0]!)).toThrow(
      "ambiguous identity"
    );
  }
});

it("keeps a collection with non-finite metadata read-only", () => {
  const raw = rawText(document([], '"size":1e400,'));
  expect(readCollection({ ...scope, raw }).access).toBe("read-only");
  expect(() => updateCollection({ ...scope, raw, operation: add("new") })).toThrow("read-only");
});

it("never evicts drafts when count, UTF-8 text, or final JSON escaping exceed capacity", () => {
  const raw = rawDocument(Array.from({ length: limits.draftCount }, () => entry("kept")));
  expect(() => updateCollection({ ...scope, raw, operation: add("new") })).toThrow("capacity");
  expect(() =>
    updateCollection({
      ...scope,
      raw: undefined,
      operation: add("é".repeat(limits.draftText / 2 + 1))
    })
  ).toThrow("256 KiB");
  const almostFull = rawDocument([entry("kept")], { extra: "x".repeat(limits.draftFile - 500) });
  expect(readCollection({ ...scope, raw: almostFull }).access).toBe("writable");
  expect(() =>
    updateCollection({ ...scope, raw: almostFull, operation: add("x" + "\n".repeat(400)) })
  ).toThrow("capacity");
});
