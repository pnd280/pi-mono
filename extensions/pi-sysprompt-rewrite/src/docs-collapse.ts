import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";

import { renameWithRetry } from "@pi-mono/libs/file-rename";

import { mapSectionBody, sectionBody } from "./rules.ts";

const PI_ENV_BULLET =
  "- You can inspect PI_* environment variables for current model and session details.";

type Sections = Record<string, string | null>;

function latestDocsBody(sectionsList: readonly Sections[]): string | undefined {
  const docs = sectionsList.filter((sections) => "docs" in sections).at(-1)?.docs;

  return typeof docs === "string" ? sectionBody("docs", docs) : undefined;
}

function applyDocsCollapse(sectionsList: readonly Sections[], docsFile: string): void {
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
      const hint = piEnv ? " PI_* env vars hold current model and session details." : "";
      sections.docs = `<docs>\nRead ${docsFile} only when asked about Pi or before extending or changing the Pi harness.${hint}\n</docs>`;
    }
  }
}

async function syncDocsFile(path: string, content: string): Promise<void> {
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

export async function collapseDocs(
  sectionsList: readonly Sections[],
  docsFile: string
): Promise<string | undefined> {
  const docsBody = latestDocsBody(sectionsList);
  if (docsBody === undefined) return undefined;

  try {
    await syncDocsFile(docsFile, docsBody);
  } catch {
    return "piDocsCollapse disabled for this session; the docs file could not be written";
  }

  applyDocsCollapse(sectionsList, docsFile);

  return undefined;
}
