import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { Type } from "typebox";
import { expect, it } from "vite-plus/test";

import nullArgs from "./index.ts";

async function receivedArguments(
  schemas: Record<string, ToolDefinition["parameters"]>,
  calls: ReturnType<typeof fauxToolCall>[]
): Promise<Map<string, unknown>> {
  const received = new Map<string, unknown>();
  const fixture = await hostFixture([
    nullArgs,
    (pi) => {
      for (const [name, parameters] of Object.entries(schemas)) {
        pi.registerTool({
          name,
          label: "Probe",
          description: "Offline fixture",
          parameters,
          async execute(_id, args) {
            received.set(name, args);

            return { content: [{ type: "text", text: "ok" }], details: undefined };
          }
        });
      }
    }
  ]);
  const { session } = fixture;

  try {
    await fixture.bind();
    const faux = fauxProvider({ provider: "null-args", models: [{ id: "offline" }] });
    session.modelRuntime.registerNativeProvider(faux.provider);
    await session.modelRuntime.refresh({ allowNetwork: false });
    await session.setModel(faux.getModel());
    faux.setResponses([fauxAssistantMessage(calls), fauxAssistantMessage("done")]);
    await session.prompt("Call the probes");
  } finally {
    await fixture.dispose();
  }

  return received;
}

it("drops optional arguments sent as the text null and passes the rest unchanged", async () => {
  const parameters = Type.Object({
    text: Type.String(),
    mode: Type.Optional(Type.Union([Type.Literal("fast"), Type.Literal("slow")])),
    note: Type.Optional(Type.String())
  });
  const keywordProbes = {
    // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema uses "then" for conditional requirements.
    conditional_probe: { if: { required: ["note"] }, then: { required: ["text"] } },
    dependencies_probe: { dependencies: { note: ["text"] } },
    dependent_required_probe: { dependentRequired: { note: ["text"] } },
    dependent_schemas_probe: { dependentSchemas: { note: { required: ["text"] } } },
    negated_probe: { not: { not: { required: ["text"] } } },
    enumerated_probe: { enum: [{ text: "null" }] },
    counted_probe: { minProperties: 1 },
    one_of_probe: {
      oneOf: [
        Type.Object({ text: Type.Optional(Type.String()) }),
        Type.Object({ text: Type.Optional(Type.Number()) })
      ]
    },
    dynamic_probe: {
      $dynamicRef: "#input",
      $defs: { input: { $dynamicAnchor: "input", required: ["text"] } }
    }
  };
  const textProbe = (options: Parameters<typeof Type.Object>[1]) =>
    Type.Object({ text: Type.Optional(Type.String()) }, options);
  const nested = {
    object: { text: "null", items: ["null", "kept"] },
    array: ["null", { text: "null" }, 0, false, null, ""]
  };
  const keptText = { text: "null" };
  const received = await receivedArguments(
    {
      probe: Type.Object({
        ...parameters.properties,
        flag: Type.Optional(Type.Boolean()),
        count: Type.Optional(Type.Number()),
        label: Type.Optional(Type.String()),
        nothing: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        object: Type.Optional(
          Type.Object({ text: Type.Optional(Type.String()), items: Type.Array(Type.String()) })
        ),
        array: Type.Optional(Type.Array(Type.Unknown()))
      }),
      composed_probe: Type.Union([
        Type.Intersect([parameters, Type.Object({ group: Type.String() })]),
        Type.Object({ other: Type.Optional(Type.Boolean()) })
      ]),
      all_of_probe: Type.Intersect([parameters, Type.Object({})]),
      referenced_probe: { $defs: { input: parameters }, $ref: "#/$defs/input" },
      constant_probe: Type.Union([textProbe({ const: keptText })]),
      ...Object.fromEntries(
        Object.entries(keywordProbes).map(([name, options]) => [name, textProbe(options)])
      )
    },
    [
      fauxToolCall("probe", {
        text: "null",
        mode: "null",
        note: "kept",
        flag: false,
        count: 0,
        label: "",
        nothing: null,
        ...nested
      }),
      fauxToolCall("composed_probe", { text: "null", group: "null", mode: "null", note: "kept" }),
      fauxToolCall("all_of_probe", { text: "null", mode: "null", note: "kept" }),
      fauxToolCall("referenced_probe", { text: "null", note: "kept" }),
      ...["constant_probe", ...Object.keys(keywordProbes)].map((name) =>
        fauxToolCall(name, keptText)
      )
    ]
  );

  expect(Object.fromEntries(received)).toEqual({
    probe: {
      text: "null",
      note: "kept",
      flag: false,
      count: 0,
      label: "",
      nothing: null,
      ...nested
    },
    composed_probe: { text: "null", group: "null", note: "kept" },
    all_of_probe: { text: "null", note: "kept" },
    referenced_probe: { text: "null", note: "kept" },
    constant_probe: keptText,
    ...Object.fromEntries(Object.keys(keywordProbes).map((name) => [name, keptText]))
  });
});
