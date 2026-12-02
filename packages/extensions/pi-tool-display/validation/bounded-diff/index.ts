import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { onTestFinished, vi } from "vite-plus/test";

import * as boundedDiff from "../../src/bounded-diff/index.ts";

export function useStepPatchDeadline(): void {
  const create = boundedDiff.createBoundedPatch;
  const patch = vi
    .spyOn(boundedDiff, "createBoundedPatch")
    .mockImplementation((options) => create({ ...options, timeoutMs: STEP_TIMEOUT_MS }));
  onTestFinished(() => patch.mockRestore());
}
