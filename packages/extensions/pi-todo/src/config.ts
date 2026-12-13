import { loadScopedSettings } from "@pi-mono/libs/settings-file";
import { z } from "zod";

const sectionSchema = z.strictObject({
  collapseWidgetByDefault: z.boolean().optional()
});

export function loadTodoConfig(
  cwd: string,
  { projectTrusted }: { projectTrusted: boolean }
): { collapseWidgetByDefault: boolean; warnings: string[] } {
  const { global, project, warnings } = loadScopedSettings("ext.pi-todo", sectionSchema, {
    cwd,
    projectTrusted
  });

  return {
    collapseWidgetByDefault:
      project?.value.collapseWidgetByDefault ?? global?.value.collapseWidgetByDefault ?? false,
    warnings
  };
}
