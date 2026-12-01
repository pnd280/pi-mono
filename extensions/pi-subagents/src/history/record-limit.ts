import { RECORD_MAX_BYTES } from "../constants.ts";

/** Check a recognised entry's original payload before stripping unknown fields from received data. */
export function withinRecordLimit(value: unknown): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(value)) <= RECORD_MAX_BYTES;
  } catch {
    return false;
  }
}
