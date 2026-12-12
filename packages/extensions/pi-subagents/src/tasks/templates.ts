import type { Template } from "../config.ts";
import type { ToolInput } from "../contract.ts";
import { checkTemplateArgs } from "./tool-schema.ts";

export function applyTemplate(
  request: ToolInput,
  templates: ReadonlyMap<string, Template>
): ToolInput {
  const { template: name, ...call } = request;
  if (name === undefined) return request;
  const template = templates.get(name);

  if (!template) {
    const names = [...templates.keys()].join(", ");

    throw new Error(
      names
        ? `Unknown template ${name}; the templates are ${names}`
        : `Unknown template ${name}; no templates are configured`
    );
  }

  checkTemplateArgs(call.launch_args ?? [], template.launchArgs, name);
  const model = call.model ?? template.model;
  const thinking = call.thinking ?? template.thinking;
  const background = call.background ?? template.background;

  return {
    ...call,
    description: `[${name}] ${call.description}`,
    ...(model === undefined ? {} : { model }),
    ...(thinking === undefined ? {} : { thinking }),
    ...(background === undefined ? {} : { background }),
    launch_args: [
      ...(call.launch_args ?? []),
      ...template.launchArgs,
      ...template.appendSystemPrompts.flatMap((path) => ["--append-system-prompt", path])
    ]
  };
}
