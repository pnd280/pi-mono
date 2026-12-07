import { RECORD_MAX_BYTES } from "../constants.ts";

export function withinRecordLimit(value: unknown): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(value)) <= RECORD_MAX_BYTES;
  } catch {
    return false;
  }
}
