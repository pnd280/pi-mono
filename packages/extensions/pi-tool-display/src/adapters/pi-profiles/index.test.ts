import { initTheme } from "@earendil-works/pi-coding-agent";
import { NOTICE_MESSAGE } from "pi-profiles/notice";
import { beforeAll, it } from "vite-plus/test";

import { renderProfileNotice } from "../../rendering/status-row.ts";
import { expectMessageUnchanged } from "../test-fixture.ts";

beforeAll(() => initTheme("dark", false));

it("keeps profile notice messages unchanged while rendering", () => {
  expectMessageUnchanged(
    renderProfileNotice,
    NOTICE_MESSAGE,
    "The active profile switched from build to plan (Plan). The user did not send this message.",
    {
      kind: "switched",
      from: { name: "build", scope: "global" },
      to: { name: "plan", scope: "global" }
    },
    "\u2192",
    "Expected renderProfileNotice to format the transition arrow instead of falling back to Pi's default message box"
  );
});
