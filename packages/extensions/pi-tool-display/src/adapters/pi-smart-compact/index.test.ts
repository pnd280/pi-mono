import { initTheme, type AgentToolResult } from "@earendil-works/pi-coding-agent";
import { contextStatusType } from "pi-smart-compact/result";
import { beforeAll, expect, it } from "vite-plus/test";

import { renderContextStatus } from "../../rendering/status-row.ts";
import { expectMessageUnchanged, renderCard } from "../test-fixture.ts";
import {
  smartCompactDisplayAdapter as compact,
  contextWindowDisplayAdapter as contextWindow
} from "./index.ts";

const usage = { tokens: 5963, contextWindow: 272000, percent: 2.192279411764706 };

beforeAll(() => initTheme("dark", false));

it.each([
  {
    name: "compact",
    adapter: compact,
    args: { instructions: "Preserve unfinished tests." },
    text: "Compaction requested.",
    details: { scheduled: true, modelOverride: "provider/nested/model-界", thinkingLevel: "high" }
  },
  {
    name: "context_window",
    adapter: contextWindow,
    args: {},
    text: JSON.stringify(usage),
    details: usage
  }
])(
  "keeps $name arguments and results unchanged while rendering",
  ({ name, adapter, args, text, details }) => {
    const supplied: AgentToolResult<unknown> = { content: [{ type: "text", text }], details };
    const before = structuredClone({ args, supplied });

    for (const showParameters of [false, true])
      for (const expanded of [false, true])
        renderCard(name, adapter, args, supplied, {
          expanded,
          showParameters,
          widths: [18, 80, 180]
        });

    expect({ args, supplied }).toEqual(before);
  }
);

it("keeps context status messages unchanged while rendering", () => {
  expectMessageUnchanged(
    renderContextStatus,
    contextStatusType,
    'Context usage: {"tokens":152340,"contextWindow":200000,"percent":76.17}',
    {
      tokens: 152340,
      contextWindow: 200000,
      percent: 76.17,
      model: "provider/model",
      countedBy: "provider/counter"
    },
    "152,340"
  );
});
