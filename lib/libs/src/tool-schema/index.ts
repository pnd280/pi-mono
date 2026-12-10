import { Type } from "typebox";
import { z } from "zod";

const supportedKeywords = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "anyOf",
  "description",
  "title",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems"
]);

type JSONSchema = z.core.JSONSchema.JSONSchema;

function isInteger(schema: JSONSchema): boolean {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];

  return types.includes("integer") && !types.includes("number");
}

function omitIntegerBounds(schema: JSONSchema): void {
  if (isInteger(schema)) {
    delete schema.minimum;
    delete schema.maximum;
  }
}

function hasExplicitBounds(schema: JSONSchema): boolean {
  return (
    isInteger(schema) &&
    ((schema.minimum !== undefined && schema.minimum !== Number.MIN_SAFE_INTEGER) ||
      (schema.maximum !== undefined && schema.maximum !== Number.MAX_SAFE_INTEGER))
  );
}

function eachChild(
  schema: JSONSchema,
  path: string,
  visit: (child: JSONSchema | boolean, path: string, inherits: boolean) => void
): void {
  for (const [name, child] of Object.entries(schema.properties ?? {}))
    visit(child, `${path}.properties.${name}`, false);
  if (schema.additionalProperties !== undefined)
    visit(schema.additionalProperties, `${path}.additionalProperties`, true);
  if (Array.isArray(schema.items))
    schema.items.forEach((child, index) => visit(child, `${path}.items.${index}`, true));
  else if (schema.items !== undefined) visit(schema.items, `${path}.items`, true);
  schema.anyOf?.forEach((child, index) => visit(child, `${path}.anyOf.${index}`, true));
}

function requireBoundDescriptions(
  schema: JSONSchema | boolean,
  path: string,
  described: boolean
): void {
  if (typeof schema === "boolean") return;
  const covered = described || (schema.description?.trim() ?? "") !== "";
  if (hasExplicitBounds(schema) && !covered)
    throw new Error(`Integer bounds at ${path} are omitted from tool schemas; describe them`);
  eachChild(schema, path, (child, childPath, inherits) =>
    requireBoundDescriptions(child, childPath, inherits && covered)
  );
}

function projectSchema(schema: JSONSchema | boolean, path: string): void {
  if (typeof schema === "boolean") return;
  omitIntegerBounds(schema);

  const names = schema.propertyNames;
  if (typeof names === "object" && names.type === "string" && Object.keys(names).length === 1)
    delete schema.propertyNames;

  for (const keyword of Object.keys(schema))
    if (!supportedKeywords.has(keyword))
      throw new Error(`Unsupported tool schema keyword "${keyword}" at ${path}`);

  eachChild(schema, path, projectSchema);
}

export function toToolSchema<Schema extends z.ZodType>(schema: Schema) {
  const options = { io: "input", cycles: "throw", reused: "inline" } as const;
  requireBoundDescriptions(z.toJSONSchema(schema, options), "<root>", false);

  const { $schema: _dialect, ...parameters } = z.toJSONSchema(schema, {
    ...options,
    override: ({ jsonSchema }) => omitIntegerBounds(jsonSchema)
  });
  projectSchema(parameters, "<root>");

  return Type.Unsafe<z.input<Schema>>(parameters);
}
