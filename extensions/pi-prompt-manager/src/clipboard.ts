import { spawn } from "node:child_process";
import { release } from "node:os";

export class NativeClipboardError extends Error {}

type NativeHelper = { command: string; args: string[]; env?: NodeJS.ProcessEnv };

function nativeHelpers(
  platform: string,
  env: NodeJS.ProcessEnv,
  osRelease: string
): NativeHelper[] {
  if (env.SSH_CONNECTION || env.SSH_TTY)
    throw new NativeClipboardError(
      "Remote clipboard access is unsupported. Use a local native clipboard session."
    );
  if (platform === "darwin")
    return [{ command: "pbcopy", args: [], env: { ...env, LC_ALL: "en_US.UTF-8" } }];
  if (platform !== "linux")
    throw new NativeClipboardError("Native clipboard supports Linux, macOS, and WSL only.");

  if (env.WSL_DISTRO_NAME || /microsoft/i.test(osRelease)) {
    return [
      {
        command: "powershell.exe",
        args: [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-STA",
          "-Command",
          "[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText([Console]::In.ReadToEnd())"
        ]
      }
    ];
  }

  const helpers: NativeHelper[] = [];

  if (env.WAYLAND_DISPLAY)
    helpers.push({ command: "wl-copy", args: ["--type", "text/plain;charset=utf-8"] });
  if (env.DISPLAY)
    helpers.push(
      { command: "xclip", args: ["-selection", "clipboard", "-in"] },
      { command: "xsel", args: ["--clipboard", "--input"] }
    );
  if (!helpers.length)
    throw new NativeClipboardError(
      "No local Wayland/X11 clipboard is available. Install wl-copy, xclip, or xsel and use a graphical session."
    );

  return helpers;
}

function runHelper(helper: NativeHelper, text: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(helper.command, helper.args, {
      stdio: ["pipe", "ignore", "ignore"],
      cwd: "/",
      detached: true,
      signal,
      killSignal: "SIGKILL",
      ...(helper.env ? { env: helper.env } : {})
    });

    child.on("error", () =>
      reject(new NativeClipboardError("Native clipboard helper could not start."))
    );
    child.stdin.on("error", () => {
      child.kill("SIGKILL");
      reject(new NativeClipboardError("Native clipboard helper did not accept the complete text."));
    });
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new NativeClipboardError("Native clipboard helper failed."))
    );
    child.stdin.end(Buffer.from(text, "utf8"));
  });
}

export async function copyNative(
  text: string,
  signal: AbortSignal,
  options: { helpers?: NativeHelper[]; timeoutMs?: number } = {}
): Promise<void> {
  const deadline = AbortSignal.timeout(options.timeoutMs ?? 5000);
  const operationSignal = AbortSignal.any([signal, deadline]);

  try {
    const helpers = options.helpers ?? nativeHelpers(process.platform, process.env, release());

    for (const helper of helpers) {
      operationSignal.throwIfAborted();

      try {
        await runHelper(helper, text, operationSignal);
        operationSignal.throwIfAborted();

        return;
      } catch {
        operationSignal.throwIfAborted();
      }
    }
  } catch (error) {
    if (error === deadline.reason)
      throw new NativeClipboardError("Native clipboard helper timed out.");
    throw error;
  }

  throw new NativeClipboardError(
    "Native clipboard failed. Check pbcopy, wl-copy, xclip/xsel, or WSL PowerShell availability. No terminal clipboard fallback was used."
  );
}
