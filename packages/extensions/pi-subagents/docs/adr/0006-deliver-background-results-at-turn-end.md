# Deliver background results at the end of each turn

[pi-subagents](../../README.md)

With `resultDelivery: "turn_end"`, the default, a busy supervisor receives ready results after each turn, not only after its final reply.

## Problem

A model that works for many turns continued on old information until its final reply, for example after a job's build failed or its server stopped.

## Decision

- The `turn_end` handler in [Delivery](../../src/delivery.ts) sends ready results with `sendMessage(message, { triggerTurn: false })` after a `stop` or `toolUse` reply, and returns `continue: true`. Pi saves the messages with their events before the next request.
- It skips failed, aborted, and length-truncated replies, so that Pi's retry and recovery run first.
- Steering with `deliverAs: "steer"` was rejected: Pi reads steering only after the whole tool batch, and **Esc** clears the steering queue while restoring only user text, so a result would be lost.
- Returning `custom_message` entry drafts from `turn_end` was rejected: Pi commits them without `message_start` and `message_end`, which RPC clients receive for every other message.
- `"settle"` keeps delivery after the final reply for users who want the model to finish first, at lower input-token cost.
