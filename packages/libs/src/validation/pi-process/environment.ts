import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { vi } from "vite-plus/test";

const inheritedEnvironment = new Set([
  "PATH",
  "TERM",
  "COLORTERM",
  "LANG",
  "SYSTEMROOT",
  "TMPDIR",
  "TMP",
  "TEMP"
]);

export function isolateEnvironment(directory: string): void {
  for (const name of Object.keys(process.env))
    if (!inheritedEnvironment.has(name.toUpperCase())) vi.stubEnv(name, undefined);
  const home = join(directory, "home");
  mkdirSync(home, { recursive: true });
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("PI_CODING_AGENT_DIR", join(directory, "agent"));
  vi.stubEnv("PI_OFFLINE", "1");
}
