import { measureHoldsWith } from "@instrument-org/shared/process-holds";
import { os, type RouterClient, type } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { trackCallsForStalls } from "./host-rpc-interceptors";
import { describeStall, watchHostStalls } from "./host-stalls";
import { overPort, serveOnPort } from "./link";

/** Holds the thread `ms` without yielding, as a loop that never ends would. */
function spinFor(ms: number) {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // Spin without yielding.
  }
}

const router = {
  debug: {
    hold: os.input(type<{ ms: number }>()).handler(({ input }) => {
      spinFor(input.ms);
    }),
  },
};

const channels: MessageChannel[] = [];
afterEach(() => {
  measureHoldsWith(() => 0);
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** The router served as the host serves its ports, the calls tracked for stalls, and a client of it. */
function served() {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    router,
    channel.port2,
    {},
    { interceptors: [trackCallsForStalls] },
  );
  return overPort<RouterClient<typeof router>>(channel.port1).client;
}

/** Stall lines, with the monitor judging each late tick at once. */
function watched() {
  const lines: string[] = [];
  const ticks = vi.fn();
  onTestFinished(
    watchHostStalls({
      log: (line) => lines.push(line),
      onTick: ticks,
      settleMs: 0,
    }),
  );
  return { lines, ticks };
}

describe("watchHostStalls", () => {
  it("logs a stall of the host's thread naming the call that held it, and beats on every tick", async () => {
    const { lines, ticks } = watched();
    const client = served();
    // A tick first, so the stall begins from one.
    await vi.waitFor(() => {
      expect(ticks).toHaveBeenCalled();
    });

    await client.debug.hold({ ms: 600 });

    await vi.waitFor(() => {
      expect(lines).toContainEqual(
        expect.stringMatching(
          /^Host thread stalled for \d+ms during debug\.hold; cpu=\d+%$/,
        ),
      );
    });
  });

  it("leaves out time the whole process was held", async () => {
    const { lines, ticks } = watched();
    await vi.waitFor(() => {
      expect(ticks).toHaveBeenCalled();
    });
    let held = 0;
    measureHoldsWith(() => held);

    spinFor(600);
    // As the watchdog counts a hold that spanned the late tick.
    held = 600;
    const after = ticks.mock.calls.length;
    await vi.waitFor(() => {
      expect(ticks.mock.calls.length).toBeGreaterThan(after + 2);
    });

    expect(lines).toEqual([]);
  });
});

describe("describeStall", () => {
  it("names what ran apart from what was only in flight", () => {
    expect(
      describeStall(new Set(["chats.send"]), ["chats.send", "chats.live.list"]),
    ).toBe("during chats.send (in flight: chats.live.list)");
    expect(describeStall(new Set(), [])).toBe("outside RPC");
  });
});
