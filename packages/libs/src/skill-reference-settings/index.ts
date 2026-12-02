import {
  defaultSkillReferenceFormat,
  skillReferenceFormatSchema
} from "@pi-mono/utils/skill-reference";
import { z } from "zod";

import {
  readScopedSections,
  type ScopedSection,
  type SettingsScopeOptions
} from "../settings-file/index.ts";

const sectionSchema = z.strictObject({
  expansionFormat: skillReferenceFormatSchema.optional()
});

function readExpansionFormat(section: ScopedSection): string | undefined {
  return section.status === "read"
    ? sectionSchema.safeParse(section.value).data?.expansionFormat
    : undefined;
}

type SkillReferenceFormatOptions = Omit<SettingsScopeOptions, "projectTrusted"> & {
  projectTrusted?: boolean | undefined;
};

export function loadSkillReferenceFormat(
  key: string,
  { projectTrusted = false, ...scope }: SkillReferenceFormatOptions
): string {
  const [global, project] = readScopedSections({ ...scope, projectTrusted }, key).map(
    readExpansionFormat
  );

  return project ?? global ?? defaultSkillReferenceFormat;
}
