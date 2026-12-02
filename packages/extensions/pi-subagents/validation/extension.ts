import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { ResultSource } from "../src/background-result.ts";
import subagents from "../src/index.ts";
import { HOLD_CHANNEL, PENDING_RESULT_CHANNEL } from "./provider.ts";

let report: (() => void) | undefined;
let reportHold: (() => void) | undefined;

// oxlint-disable-next-line typescript/unbound-method
const subscribe = ResultSource.prototype.subscribe;
// oxlint-disable-next-line typescript/unbound-method
const holdsRun = ResultSource.prototype.holdsRun;

ResultSource.prototype.subscribe = function (this: ResultSource, listener) {
  return subscribe.call(this, (event) => {
    listener(event);
    if (event.kind === "result") report?.();
  });
};

ResultSource.prototype.holdsRun = function (this: ResultSource) {
  const held = holdsRun.call(this);
  if (held) reportHold?.();

  return held;
};

export default function fixtureSubagents(pi: ExtensionAPI): void {
  report = () => pi.events.emit(PENDING_RESULT_CHANNEL, undefined);
  reportHold = () => pi.events.emit(HOLD_CHANNEL, undefined);
  subagents(pi);
}
