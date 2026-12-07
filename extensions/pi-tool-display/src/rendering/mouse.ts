import type { TuiMouseEvent } from "@earendil-works/pi-tui";

export function modifierHeld(event: TuiMouseEvent): boolean {
  return event.shift || event.alt || event.ctrl;
}
