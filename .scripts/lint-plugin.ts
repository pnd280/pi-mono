import { resolve } from "node:path";

import { definePlugin, defineRule, type ESTree } from "vite-plus/lint/plugins";

import { noCommentsRule } from "./no-comments-rule.ts";

function unknownSchema(value: ESTree.Node): string | undefined {
  let call = value;

  while (
    call.type === "CallExpression" &&
    call.callee.type === "MemberExpression" &&
    call.callee.property.type === "Identifier"
  ) {
    const { object, property } = call.callee;
    if (object.type === "Identifier" && object.name === "z")
      return property.name === "unknown" || property.name === "any" ? property.name : undefined;
    if (property.name !== "describe" && property.name !== "meta") return undefined;
    call = object;
  }

  return undefined;
}

const shapeBuilders = new Set(["object", "strictObject", "looseObject", "extend", "safeExtend"]);

const noRequiredUnknownKey = defineRule({
  create: (context) => ({
    CallExpression(node) {
      const shape = node.arguments[0];
      if (
        node.callee.type !== "MemberExpression" ||
        node.callee.property.type !== "Identifier" ||
        !shapeBuilders.has(node.callee.property.name) ||
        shape?.type !== "ObjectExpression"
      )
        return;

      for (const property of shape.properties) {
        const schema = property.type === "Property" ? unknownSchema(property.value) : undefined;
        if (schema !== undefined)
          context.report({
            node: property,
            message: `A z.${schema}() key is required in Zod 4, so the object rejects input that omits it. Add .optional(), or disable this rule where the key must be present.`
          });
      }
    }
  })
});

export default definePlugin({
  meta: { name: "workspace" },
  rules: {
    "no-comments": noCommentsRule(resolve(import.meta.dirname, "..")),
    "no-required-unknown-key": noRequiredUnknownKey
  }
});
