import { expect, it, vi } from "vitest";

import {
  endPrivateSession,
  onPrivateSessionEnd,
  onPrivateSessionStart,
  privateSessionReady,
} from "./private-session";

vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn() },
}));

it("starts a session only once the one before has cleared what they share", async () => {
  const steps: string[] = [];
  let clear = () => {};
  onPrivateSessionStart(() => void steps.push("start"));
  onPrivateSessionEnd(async () => {
    await new Promise<void>((resolve) => {
      clear = resolve;
    });
    steps.push("cleared");
  });

  await privateSessionReady();
  const ending = endPrivateSession();
  const next = privateSessionReady();
  await new Promise((resolve) => setImmediate(resolve));
  expect(steps).toEqual(["start"]);

  clear();
  await Promise.all([ending, next]);
  expect(steps).toEqual(["start", "cleared", "start"]);
});
