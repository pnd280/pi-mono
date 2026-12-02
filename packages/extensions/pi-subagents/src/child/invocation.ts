import { existsSync } from "node:fs";
import { basename } from "node:path";

export type PiInvocation = { command: string; args: string[] };

const BUN_ENTRY = /^(?:\/\$bunfs\/root\/|B:[\\/]~BUN[\\/]root[\\/])/;

export function getPiInvocation(): PiInvocation {
  const script = process.argv[1];

  if (script && !BUN_ENTRY.test(script) && existsSync(script)) {
    return { command: process.execPath, args: [script] };
  }

  if (!/^(node|bun)(\.exe)?$/.test(basename(process.execPath).toLowerCase())) {
    return { command: process.execPath, args: [] };
  }

  return { command: "pi", args: [] };
}
