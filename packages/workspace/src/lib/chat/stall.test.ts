import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { noteConnection, resetConnectionDrops } from "../connection-drops";
import { startConnectionWait } from "../connection-wait";
import { lastProgressAt, stallWatch } from "./stall";

type Part = SessionMessage.WithParts["parts"][number];

const sessionId = StoreId.newSessionId();
const START = Date.UTC(2026, 8, 29, 18, 0, 0);
const CHECK_MS = ms("30 seconds");

/** A step: one model request and the calls it made. */
function step(
  createdAt: number,
  parts: ((messageId: StoreId.Message) => Part)[],
  finishedAt?: number,
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: {
      createdAt: new Date(createdAt),
      finishReason: finishedAt === undefined ? "unknown" : "tool-calls",
      ...(finishedAt === undefined ? {} : { finishedAt: new Date(finishedAt) }),
      modelId: "glm-5.3-flash",
      providerId: "openai-compatible",
      sessionId,
    },
    parts: parts.map((part) => part(id)),
    role: "assistant",
  };
}

/** A bash call: finished at `endedAt`, or running since `startedAt`. */
const bash =
  (at: number, run: { endedAt: number } | { startedAt: number }) =>
  (messageId: StoreId.Message): Part => {
    const base = {
      input: { command: "make build", yieldMs: ms("10 minutes") },
      toolCallId: `call_${at}`,
      type: "tool-bash" as const,
    };
    const metadata = {
      createdAt: new Date(at),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    };
    return "endedAt" in run
      ? {
          ...base,
          metadata: { ...metadata, endedAt: new Date(run.endedAt) },
          output: {
            command: base.input.command,
            commands: [],
            durationMs: 1,
            exitCode: 0,
            omittedBytes: 0,
            output: "",
          },
          state: "output-available",
        }
      : {
          ...base,
          metadata: { ...metadata, startedAt: new Date(run.startedAt) },
          state: "input-available",
        };
  };

function userTurn(): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: { createdAt: new Date(START), sessionId },
    parts: [
      {
        metadata: {
          createdAt: new Date(START),
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        text: "Build the site.",
        type: "text",
      },
    ],
    role: "user",
  };
}

/**
 * Runs the 30-second check for `minutes` of fake time over the transcript
 * `at(now)` gives, and returns the minutes after the turn's start at which
 * the chat was woken.
 */
function wakesOver(
  minutes: number,
  at: (now: number) => SessionMessage.WithParts[],
  callWaitMs?: () => number,
) {
  const watch = stallWatch();
  const wokeAt: number[] = [];
  for (let elapsed = 0; elapsed < ms(`${minutes} minutes`);) {
    vi.advanceTimersByTime(CHECK_MS);
    elapsed += CHECK_MS;
    const now = Date.now();
    const progressAt = lastProgressAt(at(now), now, callWaitMs);
    if (progressAt !== undefined && watch.check(sessionId, progressAt, now)) {
      wokeAt.push((now - START) / ms("1 minute"));
    }
  }
  return wokeAt;
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a task's stall", () => {
  it("never wakes the chat while the task keeps finishing tool calls", () => {
    // One step every five seconds, each ending in a finished call.
    const busy = (now: number) => [
      userTurn(),
      ...Array.from(
        { length: Math.floor((now - START) / 5000) },
        (_, index) => {
          const at = START + index * 5000;
          return step(at, [bash(at + 1000, { endedAt: at + 4000 })], at + 1000);
        },
      ),
    ];
    expect(wakesOver(20, busy)).toEqual([]);
  });

  it("wakes at four minutes without a tool call, then eight and sixteen later", () => {
    // A model call that never answers: one step, nothing in it.
    const hung = () => [userTurn(), step(START + 1000, [])];
    expect(wakesOver(30, hung)).toEqual([4, 12, 28]);
  });

  it("counts from when the connection is back, for a task that waited for it", () => {
    const waited = (now: number) => {
      if (now === START + ms("1 minute")) {
        noteConnection(false);
        startConnectionWait(sessionId);
      }
      if (now === START + ms("20 minutes")) {
        noteConnection(true);
      }
      return [userTurn(), step(START + 1000, [])];
    };
    expect(wakesOver(25, waited)).toEqual([24]);
    resetConnectionDrops();
  });

  it("starts over once the task makes progress again", () => {
    // Stalls from the start, finishes a call at minute 6, then stalls again.
    const resumed = (now: number) => [
      userTurn(),
      ...(now >= START + ms("6 minutes")
        ? [
            step(
              START + 1000,
              [bash(START + 2000, { endedAt: START + ms("6 minutes") })],
              START + 2000,
            ),
            step(START + ms("6 minutes"), []),
          ]
        : [step(START + 1000, [])]),
    ];
    expect(wakesOver(20, resumed)).toEqual([4, 10, 18]);
  });

  it("counts a running call as progress until its tool's wait runs out", () => {
    // A ten-minute build, its call running since the turn began.
    const building = () => [
      userTurn(),
      step(START, [bash(START, { startedAt: START })], START + 1000),
    ];
    expect(wakesOver(20, building, () => ms("10.5 minutes"))).toEqual([14.5]);
  });
});
