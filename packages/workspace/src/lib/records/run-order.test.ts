import { expect, it } from "vitest";

import { type DeviceAsk } from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { type DeviceId } from "./device-id";
import { inRunOrder } from "./run-order";

// Runs on every read of a chat while a write is pending, so its cost has to
// follow the chat's length and not the length times the messages sent from
// another computer.
it("reads each message a few times however many were asked of a computer", () => {
  const turns = 200;
  const sessionId = StoreId.newSessionId();
  const device = "dev_AAAAAAAA" as DeviceId;
  let reads = 0;
  const deviceAsks: DeviceAsk[] = [];
  const writtenBy = new Map<string, DeviceId>();
  const messages = Array.from({ length: turns }, (_, turn) => {
    const [asked, notes, reply] = [0, 1, 2].map((n) =>
      StoreId.MessageSchema.parse(
        `msg_${String(turn * 3 + n).padStart(26, "0")}`,
      ),
    ) as [StoreId.Message, StoreId.Message, StoreId.Message];
    const at = new Date(turn * 1000);
    deviceAsks.push({
      at,
      device,
      from: "dev_BBBBBBBB" as DeviceId,
      id: `ask-${turn}`,
      kind: "turn",
      turn: { message: asked },
    });
    return [
      { id: asked, role: "user" },
      { id: notes, role: "user", turnAsk: `ask-${turn}` },
      { id: reply, role: "assistant" },
    ].map(({ id, role, turnAsk }) => {
      writtenBy.set(id, device);
      return {
        get id() {
          reads++;
          return id;
        },
        metadata: { createdAt: at, sessionId, ...(turnAsk && { turnAsk }) },
        parts: [],
        role,
      } as unknown as SessionMessage.WithParts;
    });
  }).flat();

  const ordered = inRunOrder(messages, { deviceAsks, writtenBy });
  expect(reads).toBeLessThan(messages.length * 20);
  expect(ordered).toEqual(messages);
});
