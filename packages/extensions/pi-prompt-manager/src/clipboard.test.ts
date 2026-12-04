import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, vi } from "vite-plus/test";

import { copyNative } from "./clipboard.ts";

const signal = () => new AbortController().signal;

it("writes complete Unicode/control/large payloads through stdin without shell interpretation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "prompt-clipboard-"));
  const path = join(directory, "captured");
  const text = " \r\n\t\x1b]52;c;literal\x07 $HOME `echo nope` 界😀".repeat(20000);

  try {
    await copyNative(text, signal(), {
      timeoutMs: STEP_TIMEOUT_MS,
      helpers: [
        {
          command: process.execPath,
          args: [
            "-e",
            "const fs=require('node:fs'); const b=[];process.stdin.on('data',x=>b.push(x));process.stdin.on('end',()=>fs.writeFileSync(process.argv[1],Buffer.concat(b)));",
            path
          ]
        }
      ]
    });
    expect(await readFile(path, "utf8")).toBe(text);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it.runIf(process.platform !== "win32")(
  "runs helpers in their own process group, so suspending Pi does not stop a clipboard owner",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "prompt-clipboard-group-"));
    const path = join(directory, "group");

    try {
      await copyNative("payload", signal(), {
        timeoutMs: STEP_TIMEOUT_MS,
        helpers: [
          {
            command: process.execPath,
            args: [
              "-e",
              "process.stdin.resume();process.stdin.on('end',()=>{let own=true;try{process.kill(-process.pid,0)}catch{own=false}require('node:fs').writeFileSync(process.argv[1],String(own))});",
              path
            ]
          }
        ]
      });
      expect(await readFile(path, "utf8")).toBe("true");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
);

it("has a five-second deadline and cancellation prevents later helper fallback", async () => {
  const directory = await mkdtemp(join(tmpdir(), "prompt-clipboard-cancel-"));
  const path = join(directory, "must-not-exist");
  const release = join(directory, "release");
  const started = join(directory, "started");
  const helpers = [
    {
      command: process.execPath,
      args: [
        "-e",
        "process.stdin.resume();setInterval(()=>{if(require('node:fs').existsSync(process.argv[1]))process.exit(1)},10)",
        release
      ]
    },
    {
      command: process.execPath,
      args: [
        "-e",
        "process.stdin.resume();require('node:fs').writeFileSync(process.argv[1],'');setInterval(()=>{},1000)",
        started
      ]
    },
    {
      command: process.execPath,
      args: ["-e", "require('node:fs').writeFileSync(process.argv[1],'ran')", path]
    }
  ];
  const ready = AbortSignal.timeout(STEP_TIMEOUT_MS);
  const timedCaller = new AbortController();
  let timedOutcome: Promise<unknown> | undefined;

  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      const deadline = new AbortController();
      setTimeout(
        () => deadline.abort(new DOMException("Timed out.", "TimeoutError")),
        milliseconds
      );

      return deadline.signal;
    });
    let settled = false;
    const timed = copyNative("payload", timedCaller.signal, { helpers }).finally(() => {
      settled = true;
    });
    timedOutcome = timed.then(
      () => undefined,
      (error: unknown) => error
    );
    await vi.advanceTimersByTimeAsync(1000);
    await writeFile(release, "");
    while (!existsSync(started)) await delay(10, undefined, { signal: ready });
    await vi.advanceTimersByTimeAsync(3999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    await expect(timed).rejects.toThrow("Native clipboard helper timed out.");
    vi.useRealTimers();
    vi.restoreAllMocks();
    const controller = new AbortController();
    const pending = copyNative("payload", controller.signal, { helpers });
    const cancelled = new Error("cancelled");
    controller.abort(cancelled);
    await expect(pending).rejects.toBe(cancelled);
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    timedCaller.abort();
    await timedOutcome;
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  }
});
