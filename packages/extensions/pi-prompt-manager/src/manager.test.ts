import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, vi } from "vite-plus/test";

import { collection, entry, managerFixture } from "./test-fixture.ts";

const sensitive = async () => {
  throw new Error("sensitive source text");
};

it("keeps the first capture failure notification generic", async () => {
  const fixture = managerFixture({
    repository: {
      read: vi.fn(),
      mutate: async () => ({ status: "failed", message: "sensitive failure detail" })
    }
  });

  try {
    fixture.manager.capture("prompt");
    await vi.waitFor(() => expect(fixture.notices).toHaveLength(1), { timeout: STEP_TIMEOUT_MS });
    expect(fixture.notices.join()).not.toContain("sensitive");
  } finally {
    await fixture.manager.dispose();
  }
});

it("does not expose arbitrary host or clipboard helper errors", async () => {
  const fixture = managerFixture({
    repository: { read: sensitive, mutate: vi.fn() },
    copy: sensitive
  });

  try {
    await fixture.manager.command("drafts copy 1");
    await fixture.manager.copy(collection([entry("source")]).entries[0]!);
    expect(fixture.notices).toHaveLength(2);
    expect(fixture.notices.join()).not.toContain("sensitive");
  } finally {
    await fixture.manager.dispose();
  }
});
