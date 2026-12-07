import { expect, it } from "vite-plus/test";

import { decodeUtf8Window } from "./utf8.ts";

it("clips every UTF-8 boundary without introducing replacement characters", () => {
  const text = "a界😀z";
  const bytes = Buffer.from(text);

  for (const [limit, prefix, suffix] of [
    [0, "", ""],
    [1, "a", "z"],
    [2, "a", "z"],
    [3, "a", "z"],
    [4, "a界", "z"],
    [5, "a界", "😀z"],
    [6, "a界", "😀z"],
    [7, "a界", "😀z"],
    [8, "a界😀", "界😀z"],
    [9, "a界😀z", "a界😀z"]
  ] as const) {
    expect(decodeUtf8Window(bytes.subarray(0, limit), "head")).toEqual({
      text: prefix,
      omittedBytes: limit - Buffer.byteLength(prefix)
    });
    expect(decodeUtf8Window(bytes.subarray(bytes.length - limit), "tail")).toEqual({
      text: suffix,
      omittedBytes: limit - Buffer.byteLength(suffix)
    });
  }
});

it.each([
  [[0x61, 0xff, 0x62], undefined, "a�b", 0],
  [[0xff, 0xe7, 0x95], "head", "�", 2],
  [[0x95, 0x8c, 0xff], "tail", "�", 2],
  [[0xff, 0x80], "head", "��", 0],
  [[0x80, 0x80, 0x80, 0x80, 0x61], "tail", "�a", 3]
] as const)(
  "replaces invalid bytes in %j and counts only discarded source bytes",
  (bytes, edge, text, omittedBytes) => {
    expect(decodeUtf8Window(Buffer.from(bytes), edge)).toEqual({ text, omittedBytes });
  }
);
