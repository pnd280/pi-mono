import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  readScopedSections,
  type ScopedSection,
  type SettingsScopeOptions
} from "@pi-mono/libs/settings-file";
import { z } from "zod";

import { parseRules } from "./rules.ts";

const SETTINGS_KEY = "ext.pi-sysprompt-rewrite";
const DEFAULT_DOCS_FILE_NAME = "pi-docs.md";

const settingsSchema = z.strictObject({
  rules: z.unknown().optional(),
  piDocsCollapse: z.unknown().optional()
});

const docsCollapseSchema = z.strictObject({
  enabled: z.boolean().optional(),
  fileName: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,128}\.md$/)
    .optional()
});

export function loadRewriteConfig(options: SettingsScopeOptions) {
  const [global, project] = readScopedSections(options, SETTINGS_KEY);
  const warnings: string[] = [];
  const parseDocsCollapse = (section: ScopedSection, settings: z.output<typeof settingsSchema>) =>
    parse(
      docsCollapseSchema,
      settings.piDocsCollapse,
      `piDocsCollapse in ${section.scope} settings is invalid; expected enabled and a bare .md fileName; piDocsCollapse disabled`,
      warnings
    );

  const globalSettings = readScope(global, "rules and piDocsCollapse", warnings);
  const { rules, warnings: ruleWarnings } = parseRules(globalSettings?.rules);

  warnings.push(...ruleWarnings);

  const globalCollapse = globalSettings && parseDocsCollapse(global, globalSettings);
  const projectSettings = project && readScope(project, "piDocsCollapse", warnings);
  const projectCollapse = project
    ? projectSettings && parseDocsCollapse(project, projectSettings)
    : {};

  if (!globalCollapse || !projectCollapse) return { rules, docsFile: undefined, warnings };

  const enabled = projectCollapse.enabled ?? globalCollapse.enabled ?? false;
  const fileName = projectCollapse.fileName ?? globalCollapse.fileName ?? DEFAULT_DOCS_FILE_NAME;

  return {
    rules,
    docsFile: enabled ? join(tmpdir(), fileName) : undefined,
    warnings
  };
}

function parse<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  warning: string,
  warnings: string[]
): z.output<Schema> | undefined {
  const parsed = schema.safeParse(value === undefined ? {} : value);

  if (parsed.success) return parsed.data;

  warnings.push(warning);

  return undefined;
}

function readScope(section: ScopedSection, disabled: string, warnings: string[]) {
  if (section.status === "unreadable") {
    warnings.push(`${section.scope} settings.json could not be read; ${disabled} disabled`);

    return undefined;
  }

  return parse(
    settingsSchema,
    section.value,
    `${SETTINGS_KEY} in ${section.scope} settings is invalid; expected only rules and piDocsCollapse; ${disabled} disabled`,
    warnings
  );
}
