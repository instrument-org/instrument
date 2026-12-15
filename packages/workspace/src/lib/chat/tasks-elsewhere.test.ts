import { describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { type TaskAsk } from "../../schemas/task-ask";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { ASK_EXPIRES_MS, askStep, UNSTARTED_WAKE_MS } from "./tasks-elsewhere";

const ASKED_AT = new Date("2026-03-02T10:00:00Z");

const ask: TaskAsk = {
  at: ASKED_AT,
  brief: "Turn off Slack sounds.",
  device: DEVICE_B,
  forkedAt: StoreId.newMessageId(),
  from: DEVICE_A,
  handle: "t1",
  id: StoreId.newSessionId(),
  title: "Turn off Slack sounds",
};

const after = (ms: number) => new Date(ASKED_AT.getTime() + ms);

describe("askStep", () => {
  it.each([
    [
      "waits before the few minutes are up",
      UNSTARTED_WAKE_MS - 1,
      false,
      "none",
    ],
    [
      "says it has not started once they are",
      UNSTARTED_WAKE_MS,
      false,
      "unstarted",
    ],
    ["says so once", UNSTARTED_WAKE_MS, true, "none"],
    ["takes it back after the hour", ASK_EXPIRES_MS, true, "expired"],
  ])("%s", (_, waited, toldUnstarted, kind) => {
    expect(
      askStep({
        ask,
        endedAt: undefined,
        now: after(waited),
        started: false,
        told: { unstarted: toldUnstarted },
      }).kind,
    ).toBe(kind);
  });

  it("leaves a withdrawn ask alone", () => {
    expect(
      askStep({
        ask: { ...ask, withdrawn: true },
        endedAt: undefined,
        now: after(ASK_EXPIRES_MS * 2),
        started: false,
        told: { unstarted: true },
      }).kind,
    ).toBe("none");
  });

  it("reports a turn's end once, and the next one again", () => {
    const endedAt = after(60_000);
    const step = (told: Date | undefined) =>
      askStep({
        ask,
        endedAt,
        now: after(ASK_EXPIRES_MS * 2),
        started: true,
        told: { lastAt: told, unstarted: false },
      }).kind;
    expect(step(undefined)).toBe("ended");
    expect(step(after(61_000))).toBe("none");
    expect(step(after(30_000))).toBe("ended");
  });
});
