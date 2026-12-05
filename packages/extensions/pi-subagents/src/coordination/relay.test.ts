import { expect, test } from "vite-plus/test";

import type { ChildMessage, SlotReply } from "./protocol.ts";
import { Relay } from "./relay.ts";

test("a delayed failure to forward an old slot reply keeps the same-ID replacement request", async () => {
  const request = { kind: "slot-request", request_id: "slot", owner: "child" } as const;
  const release = { kind: "slot-release", request_id: "slot", owner: "child" } as const;
  const grant: SlotReply = { request_id: "slot", owner: "child", granted: true };
  const oldReply = Promise.withResolvers<void>();
  const upstream: ChildMessage[] = [];
  const replies: [string, SlotReply][] = [];
  const relay = new Relay(
    {
      self: "parent",
      send: (message) => upstream.push(message),
      reply: (child, message) => {
        replies.push([child, message]);

        return replies.length === 1 ? oldReply.promise : Promise.resolve();
      }
    },
    { accept: () => false, belongsTo: (child, owner) => child === owner },
    { maxConcurrent: 1, maxQueued: 0 }
  );

  try {
    relay.receive("child", request);
    const oldForward = relay.reply(grant);
    relay.receive("child", release);
    relay.receive("child", request);
    oldReply.reject(new Error("old reply failed"));
    await expect(oldForward).rejects.toThrow("old reply failed");
    expect(upstream).toEqual([request, release, request]);

    await relay.reply(grant);
    relay.receive("child", release);

    expect(replies).toEqual([
      ["child", grant],
      ["child", grant]
    ]);
    expect(upstream).toEqual([request, release, request, release]);
  } finally {
    relay.shutdown();
  }
});
