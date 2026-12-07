import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";

import { renameWithRetry } from "@pi-mono/libs/file-rename";

import { mapSectionBody, sectionBody } from "./rules.ts";

const PI_ENV_BULLET =
  "- You can inspect PI_* environment variables for current model and session details.";

type Sections = Record<string, string | null>;

export function latestDocsBody(sectionsList: readonly Sections[]): string | undefined {
  let body: string | undefined;

  for (const sections of sectionsList) {
    if (!("docs" in sections)) continue;

    const docs = sections.docs;
    body = typeof docs === "string" ? sectionBody("docs", docs) : undefined;
  }

  return body;
}

export function collapseDocs(sectionsList: readonly Sections[], docsFile: string): void {
  let docsActive = false;
  let piEnv = false;

  for (const sections of sectionsList) {
    if ("docs" in sections) docsActive = typeof sections.docs === "string";

    const previousPiEnv: boolean = piEnv;
    const rules = sections.rules;

    if (typeof rules === "string") {
      const lines = sectionBody("rules", rules).split("\n");
      const kept = lines.filter((line) => line !== PI_ENV_BULLET);
      piEnv = docsActive && kept.length < lines.length;

      if (piEnv) sections.rules = mapSectionBody("rules", rules, () => kept.join("\n"));
    } else if (rules === null) {
      piEnv = false;
    }

    if (docsActive && (typeof sections.docs === "string" || piEnv !== previousPiEnv)) {
      sections.docs = `<docs>\n${docsPointer(docsFile, piEnv)}\n</docs>`;
    }
  }
}

function docsPointer(docsFile: string, piEnv: boolean): string {
  const pointer = `Read ${docsFile} only when asked about Pi or before extending or changing the Pi harness.`;

  return piEnv ? `${pointer} PI_* env vars hold current model and session details.` : pointer;
}

export async function syncDocsFile(path: string, content: string): Promise<void> {
  if ((await readFile(path, "utf8").catch(() => undefined)) === content) return;

  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporary, content, { flag: "wx", mode: 0o600 });
    await renameWithRetry(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
