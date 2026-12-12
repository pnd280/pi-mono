import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadScopedSettings, type SettingsScopeOptions } from "@pi-mono/libs/settings-file";
import { z } from "zod";

import { parseRules } from "./rules.ts";

const DEFAULT_DOCS_FILE_NAME = "pi-docs.md";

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
