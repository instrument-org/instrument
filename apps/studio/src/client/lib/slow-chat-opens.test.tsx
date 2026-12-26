import { SlowChatOpenSchema, slowChatOpenLine } from "@/shared/slow-chat-open";
import { type ChatId } from "@instrument-org/workspace/client";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useChatOpenStep, watchSlowChatOpens } from "./slow-chat-opens";

const { report } = vi.hoisted(() => ({
  report: vi.fn((_open: unknown) => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: { noteSlowChatOpen: { call: report } },
  }),
}));

const A = "2026-12-01-first-chat-aaaa" as ChatId;
const B = "2026-12-01-second-chat-bbbb" as ChatId;

let up: ChatId | undefined;
let change = () => {};
let stop = () => {};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "Date",
      "performance",
      "requestAnimationFrame",
      "setTimeout",
      "clearTimeout",
    ],
  });
  up = undefined;
  stop = watchSlowChatOpens({
    chatUp: () => up,
    subscribe: (onChange) => {
      change = onChange;
      return () => {};
    },
  });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  report.mockClear();
});

function bringUp(chat: ChatId) {
  up = chat;
  change();
}

function lines() {
  return report.mock.calls.map(([open]) =>
    slowChatOpenLine(SlowChatOpenSchema.parse(open)),
  );
}

/** A chat's screen, with what it has read so far. */
function Screen({ details, turns }: { details?: number; turns?: number }) {
  useChatOpenStep(A, "turns", {
    isReached: turns !== undefined,
    readAt: turns,
  });
  useChatOpenStep(A, "details", {
    isReached: details !== undefined,
    readAt: details,
  });
  useChatOpenStep(A, "session");
  useChatOpenStep(A, "mount");
  return null;
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const epochNow = () => performance.timeOrigin + performance.now();

it("says which part of a slow chat took the time", async () => {
  bringUp(A);
  await wait(50);
  const { rerender } = render(<Screen />);
  await wait(1200);
  const details = epochNow();
  rerender(<Screen details={details} />);
  await wait(300);
  const turns = epochNow();
  // Read, and then slow to draw.
  await wait(200);
  rerender(<Screen details={details} turns={turns} />);
  await wait(100);
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toMatch(
    /^Slow chat open: shown after=17\d\dms by=none \(mount=50ms session=0ms details=1200ms turns=300ms draw=2\d\dms\)$/,
  );
});

it("counts from the press, which a busy window hears of late", async () => {
  const pressed = performance.now();
  await wait(1500);
  const press = new MouseEvent("pointerdown");
  Object.defineProperty(press, "timeStamp", { value: pressed });
  window.dispatchEvent(press);
  bringUp(A);
  render(<Screen details={1} turns={1} />);
  await wait(100);
  expect(lines()[0]).toMatch(
    /shown after=15\d\dms by=pointerdown \(press=1500ms /,
  );
});

it("says what a chat left before it was up was waiting for", async () => {
  bringUp(A);
  render(<Screen />);
  await wait(4000);
  bringUp(B);
  expect(lines()).toEqual([
    "Slow chat open: left after=4000ms by=none waiting=details (mount=0ms session=0ms)",
  ]);
});

it("tells of a chat that has not come up while it still has not", async () => {
  bringUp(A);
  await wait(10_000);
  expect(lines()).toEqual([
    "Slow chat open: still after=10000ms by=none waiting=mount",
  ]);
});

it("says nothing of a chat that comes up at once, or is passed over", async () => {
  bringUp(A);
  render(<Screen details={1} turns={1} />);
  await wait(100);
  bringUp(B);
  await wait(300);
  bringUp(A);
  await wait(300);
  expect(lines()).toEqual([]);
});
