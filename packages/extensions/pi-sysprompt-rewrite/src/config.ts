import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadScopedSettings, type SettingsScopeOptions } from "@pi-mono/libs/settings-file";
import { z } from "zod";

const DEFAULT_DOCS_FILE_NAME = "pi-docs.md";
const MAX_RULES = 100;
const MAX_TEXT_LENGTH = 4096;

const settingsSchema = z.strictObject({
  rules: z.unknown().optional(),
  piDocsCollapse: z
    .strictObject({
      enabled: z.boolean().optional(),
      fileName: z
        .string()
        .regex(/^[A-Za-z0-9._-]{1,128}\.md$/)
        .optional()
    })
    .optional()
});

const ruleSchema = z.strictObject({
  match: z.string().min(1).max(MAX_TEXT_LENGTH),
  flags: z
    .string()
    .regex(/^[imsu]*$/)
    .optional(),
  replace: z.string().max(MAX_TEXT_LENGTH),
  sections: z.array(z.string().min(1).max(MAX_TEXT_LENGTH)).max(MAX_RULES).optional()
});

const rulesSchema = z.array(z.unknown()).max(MAX_RULES);

export type RewriteRule = {
  pattern: RegExp;
  replace: string;
  sections: ReadonlySet<string> | undefined;
};

function parseRules(rawRules: unknown): { rules: RewriteRule[]; warnings: string[] } {
  if (rawRules === undefined) return { rules: [], warnings: [] };

  const parsed = rulesSchema.safeParse(rawRules);

  if (!parsed.success) {
    return {
      rules: [],
      warnings: [`rules is invalid; expected a list of at most ${MAX_RULES} rules; rules disabled`]
    };
  }

  const rules: RewriteRule[] = [];
  const warnings: string[] = [];

  for (const [index, rawRule] of parsed.data.entries()) {
    const rule = ruleSchema.safeParse(rawRule);

    if (!rule.success) {
      warnings.push(
        `rules[${index}] skipped: invalid rule; check match, flags, replace, sections, and unknown fields`
      );
      continue;
    }

    let pattern: RegExp;

    try {
      pattern = new RegExp(rule.data.match, `${rule.data.flags ?? ""}g`);
    } catch {
      warnings.push(`rules[${index}] skipped: invalid regular expression or flags`);
      continue;
    }

    rules.push({
      pattern,
      replace: rule.data.replace,
      sections: rule.data.sections && new Set(rule.data.sections)
    });
  }

  return { rules, warnings };
}

export function loadRewriteConfig(options: SettingsScopeOptions) {
  const { global, project, warnings } = loadScopedSettings(
    "ext.pi-sysprompt-rewrite",
    settingsSchema,
    options
  );
  const { rules, warnings: ruleWarnings } = parseRules(global?.value.rules);
  const collapse = { ...global?.value.piDocsCollapse, ...project?.value.piDocsCollapse };

  return {
    rules,
    docsFile: collapse.enabled
      ? join(tmpdir(), collapse.fileName ?? DEFAULT_DOCS_FILE_NAME)
      : undefined,
    warnings: [...warnings, ...ruleWarnings]
  };
}
