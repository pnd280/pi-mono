import { expect, it } from "vite-plus/test";

import { expandSkillReferences } from "./skill-reference.ts";

const review = { "/skill:review": "/skills/review/SKILL.md" };
const chained = { "/skill:review": "/skill:plan", "/skill:plan": "/skills/plan.md" };
const reference = "/skill:review (/skills/review/SKILL.md)";

it.each([
  [reference, review, "{command} ({path})", true, ` ${reference}`],
  [` ${reference}`, review, "{command} ({path})", true, ` ${reference}`],
  ["/skill:review", chained, "{path}", true, " /skill:plan"],
  ["/skill:review rest", review, "{command} ({path})", false, "/skill:review rest"]
] as const)(
  "pads %j only when a leading reference would start a skill command",
  (text, skills, format, resolves, expected) => {
    const catalog = { skills: new Map(Object.entries(skills)), templates: new Set<string>() };
    const resolve = (token: string) => (resolves ? token : undefined);
    expect(expandSkillReferences(text, { catalog, format, resolve })).toBe(expected);
  }
);
