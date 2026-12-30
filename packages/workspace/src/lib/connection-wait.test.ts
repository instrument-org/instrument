import ms from "ms";
import { expect, it, onTestFinished, vi } from "vitest";

import { StoreId } from "../schemas/store-id";
import { noteConnection, resetConnectionDrops } from "./connection-drops";
import {
  onConnectionWaitChange,
  startConnectionWait,
  waitsLongForConnection,
} from "./connection-wait";

it("tells of a wait turning long as it does, with no try near", () => {
  vi.useFakeTimers();
  const sessionId = StoreId.newSessionId();
  const heard: boolean[] = [];
  const stop = onConnectionWaitChange(() => {
    heard.push(waitsLongForConnection(sessionId));
  });
  onTestFinished(() => {
    stop();
    resetConnectionDrops();
    vi.useRealTimers();
  });
  noteConnection(false);
  startConnectionWait(sessionId);
  vi.advanceTimersByTime(ms("4 minutes"));
  startConnectionWait(sessionId);
  expect(heard).toEqual([false, false]);
  vi.advanceTimersByTime(ms("1 minute"));
  expect(heard).toEqual([false, false, true]);
});
