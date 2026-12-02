import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { readSettingsFile, readSettingsRecord } from "@pi-mono/libs/settings-file";
import { expandHomePath } from "@pi-mono/utils/paths";
import { z } from "zod";

const SETTINGS_KEY = "ext.pi-model-prompt";

const SEPARATOR = "\n\n";

const MAX_RULES = 100;
const MAX_PATTERN_LENGTH = 512;
const MAX_FILES_PER_RULE = 32;
const MAX_PATH_LENGTH = 4096;

const ruleSchema = z.strictObject({
  match: z.string().min(1).max(MAX_PATTERN_LENGTH),
  append: z.array(z.string().min(1).max(MAX_PATH_LENGTH)).max(MAX_FILES_PER_RULE).optional()
});

const sectionSchema = z.strictObject({
  rules: z.array(z.unknown()).max(MAX_RULES).optional()
});

type ModelRule = {
  pattern: RegExp;
  append: readonly string[] | undefined;
};

type ModelPromptConfig = {
  rules: ModelRule[];
  warnings: string[];
};

export type ModelPromptSnapshot = {
  readonly warnings: readonly string[];
  appendTextFor(modelKey: string): string | undefined;
};

export function loadModelPromptSnapshot(agentDir: string): ModelPromptSnapshot {
  const { rules, warnings } = loadModelPromptConfig(agentDir);
  const files = new Map<string, string>();

  for (const path of new Set(rules.flatMap((rule) => rule.append ?? []))) {
    try {
      files.set(path, readPrompt(path));
    } catch {
      warnings.push(
        `${path} must be a readable regular UTF-8 file up to 1 MiB; rules listing it add nothing until /reload`
      );
    }
  }

  return {
    warnings,
    appendTextFor(modelKey) {
      const paths = selectAppendFiles(rules, modelKey);
      if (paths === undefined) return undefined;
      const added: string[] = [];

      for (const path of paths) {
        const text = files.get(path);
        if (text === undefined) return undefined;
        if (text !== "") added.push(text);
      }

      if (added.length === 0) return undefined;

      return added.join(SEPARATOR);
    }
  };
}

function loadModelPromptConfig(agentDir: string): ModelPromptConfig {
  const warnings: string[] = [];
  let record: Record<string, unknown>;

  try {
    record = readSettingsRecord(join(agentDir, "settings.json"));
  } catch {
    return { rules: [], warnings: ["settings.json could not be read; rules disabled"] };
  }

  const rawSection = record[SETTINGS_KEY];

  if (rawSection === undefined) return { rules: [], warnings };

  const section = sectionSchema.safeParse(rawSection);

  if (!section.success) {
    return {
      rules: [],
      warnings: [
        `${SETTINGS_KEY} is invalid; expected only rules (at most ${MAX_RULES}); rules disabled`
      ]
    };
  }

  const rules: ModelRule[] = [];
  const home = homedir();

  for (const [index, rawRule] of (section.data.rules ?? []).entries()) {
    const rule = ruleSchema.safeParse(rawRule);

    if (!rule.success) {
      warnings.push(
        `rules[${index}] skipped: invalid rule; check match, append, and unknown fields`
      );
      continue;
    }

    let pattern: RegExp;

    try {
      pattern = new RegExp(rule.data.match);
    } catch {
      warnings.push(`rules[${index}] skipped: invalid regular expression`);
      continue;
    }

    rules.push({
      pattern,
      append: rule.data.append?.map((path) => resolve(agentDir, expandHomePath(path, home)))
    });
  }

  return { rules, warnings };
}

function selectAppendFiles(
  rules: readonly ModelRule[],
  modelKey: string
): readonly string[] | undefined {
  for (const rule of rules) {
    if (rule.append !== undefined && rule.pattern.test(modelKey)) return rule.append;
  }

  return undefined;
}

function readPrompt(path: string): string {
  const text = readSettingsFile(path);
  if (text === undefined) throw new Error();

  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
