import type { RewriteRule } from "./config.ts";

export function sectionBody(name: string, content: string): string {
  const open = `<${name}>\n`;
  const close = `\n</${name}>`;

  return content.startsWith(open) && content.endsWith(close)
    ? content.slice(open.length, -close.length)
    : content;
}

export function mapSectionBody(
  name: string,
  content: string,
  map: (body: string) => string
): string {
  const body = sectionBody(name, content);

  return body === content ? map(content) : `<${name}>\n${map(body)}\n</${name}>`;
}

export function rewriteSection(
  rules: readonly RewriteRule[],
  name: string,
  content: string
): string {
  return mapSectionBody(name, content, (body) => {
    for (const rule of rules) {
      if (rule.sections && !rule.sections.has(name)) continue;
      body = body.replace(rule.pattern, rule.replace);
    }

    return body;
  });
}
