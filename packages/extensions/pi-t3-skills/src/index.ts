import { readFile } from "node:fs/promises";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { joinInputChain } from "@pi-mono/libs/input-chain";
import { loadSkillReferenceFormat } from "@pi-mono/libs/skill-reference-settings";
import {
  defaultSkillReferenceFormat,
  expandSkillReferences,
  skillReferenceCatalog
} from "@pi-mono/utils/skill-reference";

import { removeT3SkillSuffix } from "./t3-suffix.ts";

const T3_EXTENSION_ENV = "T3_PI_MCP_EXTENSION_PATH";

const SUFFIX_RANK = 90;

const CHIP_RANK = 110;

function chipCommand(token: string): string | undefined {
  return token.startsWith("$") ? `/skill:${token.slice(1)}` : undefined;
}

export default function t3Skills(pi: ExtensionAPI): void {
  if (!process.env[T3_EXTENSION_ENV]) return;

  const input = joinInputChain(pi, { id: "pi-t3-skills" });
  let format = defaultSkillReferenceFormat;

  input.transform(SUFFIX_RANK, async (event) => {
    const text = await removeT3SkillSuffix(event.text, pi.getCommands(), (path) =>
      readFile(path, "utf8")
    );

    return text === event.text ? undefined : { action: "transform", text };
  });

  input.transform(CHIP_RANK, (event) => {
    const text = expandSkillReferences(event.text, {
      catalog: skillReferenceCatalog(pi.getCommands()),
      format,
      resolve: chipCommand
    });

    return text === event.text ? undefined : { action: "transform", text };
  });

  pi.on("session_start", (_event, ctx) => {
    format = loadSkillReferenceFormat("ext.pi-t3-skills", {
      cwd: ctx.cwd,
      projectTrusted: ctx.isProjectTrusted()
    });
  });
}
