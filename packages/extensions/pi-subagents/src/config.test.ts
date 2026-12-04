import { posix, win32 } from "node:path";

import { describe, expect, test } from "vite-plus/test";

import { settingsPath } from "./config.ts";

describe("settingsPath", () => {
  test.each([
    ["/c/tools/a.ts", win32, "C:\\tools\\a.ts"],
    ["/mnt/c/tools/a.ts", win32, "C:\\tools\\a.ts"],
    ["/cygdrive/c/tools/a.ts", win32, "C:\\tools\\a.ts"],
    ["/c/tools/a.ts", posix, "/c/tools/a.ts"]
  ])("resolves %s to the file that Pi reads", (entry, paths, expected) => {
    const settings = paths === win32 ? "D:\\proj\\.pi\\settings.json" : "/proj/.pi/settings.json";

    expect(settingsPath(entry, settings, paths)).toBe(expected);
  });
});
