import { type CaptureContext } from "@instrument-org/shared";
import { createAlarmGate } from "@instrument-org/shared/alarms";
import { createPayloadAlarms } from "@instrument-org/shared/rpc-payload-alarms";
import { eventIterator, os, type RouterClient, type } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  breadcrumbCalls,
  callsSinceTick,
  estimatedBytes,
  logPayloadTotals,
  meterPayloads,
  trackCallsForStalls,
  withCallBreadcrumbs,
} from "./host-rpc-interceptors";
import { overPort, serveOnPort, type ServedCallInterceptor } from "./link";

const router = {
  chats: {
    fail: os.handler(() => {
      throw new Error("no such chat");
    }),
    failAtLength: os.handler(() => {
      throw new Error("x".repeat(10_000));
    }),
    list: os
      .input(type<{ count: number }>())
      .handler(({ input }) => Array.from({ length: input.count }, () => "x")),
    live: {
      list: os
        .output(eventIterator(type<string>()))
        .handler(async function* () {
          yield "a".repeat(1_000);
          yield "b".repeat(2_000);
        }),
      waiting: os
        .output(eventIterator(type<string>()))
        .handler(async function* ({ signal }) {
          yield "first";
          await new Promise<void>((resolve) => {
            signal?.addEventListener("abort", () => {
              resolve();
            });
          });
        }),
    },
  },
};

const channels: MessageChannel[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** `router` served over a node MessageChannel with `interceptors`, and a client of it. */
function served(interceptors: ServedCallInterceptor[]) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(router, channel.port2, {}, { interceptors });
  return overPort<RouterClient<typeof router>>(channel.port1).client;
}

/** Window 7's payload alarms, and what they warned of. */
function windowAlarms(
  limits: Partial<Parameters<typeof createPayloadAlarms>[0]["limits"]> = {},
) {
  const warnings: string[] = [];
  const alarms = createPayloadAlarms({
    gate: createAlarmGate(),
    limits: {
      largeBytes: 256_000,
      largeMessages: 10,
      messageBytes: 1_000_000,
      minuteBytes: 10_000_000,
      procedureStreams: 50,
      windowStreams: 200,
      ...limits,
    },
    warn: (line) => warnings.push(line),
    window: 7,
  });
  return { alarms, warnings };
}

/** The breadcrumbs a capture made now carries. */
function breadcrumbsNow() {
  let context: CaptureContext | undefined;
  withCallBreadcrumbs((_error, given) => {
    context = given;
  })(new Error("failed"), {
    breadcrumbs: [
      { category: "log", level: "info", message: "earlier", timestamp: 0 },
    ],
    rpcPath: "chats.open",
  });
  return context;
}

describe("the calls the host serves, as breadcrumbs", () => {
  it("adds each call and how it ended to a capture's breadcrumbs, after the ones it brought, and leaves out an opened stream", async () => {
    const client = served([breadcrumbCalls]);
    await client.chats.list({ count: 1 });
    await expect(client.chats.fail()).rejects.toThrow();
    for await (const item of await client.chats.live.list()) {
      expect(item).toBeTruthy();
    }

    const context = breadcrumbsNow();

    expect(context?.rpcPath).toBe("chats.open");
    expect(
      context?.breadcrumbs?.slice(-3).map(({ category, level, message }) => ({
        category,
        level,
        message,
      })),
    ).toEqual([
      { category: "log", level: "info", message: "earlier" },
      { category: "host.rpc", level: "info", message: "chats.list ok" },
      {
        category: "host.rpc",
        level: "error",
        message: expect.stringMatching(/^chats\.fail failed: /),
      },
    ]);
  });

  it("cuts a long message as main cuts its own breadcrumbs", async () => {
    const client = served([breadcrumbCalls]);
    await expect(client.chats.failAtLength()).rejects.toThrow();

    const message = breadcrumbsNow()?.breadcrumbs?.at(-1)?.message;
    expect(message).toHaveLength(501);
    expect(message?.endsWith("…")).toBe(true);
  });

  it("keeps the last 50 calls", async () => {
    const client = served([breadcrumbCalls]);
    for (let call = 0; call < 60; call++) {
      await client.chats.list({ count: call });
    }

    // The one the capture brought, then the host's own.
    expect(breadcrumbsNow()?.breadcrumbs).toHaveLength(51);
  });
});

describe("what the host's calls send, by procedure", () => {
  it("logs each procedure's answers and stream items, the largest first, and starts the next totals", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const lines: string[] = [];
    const stop = logPayloadTotals((line) => lines.push(line), 60_000);
    const client = served([meterPayloads(windowAlarms().alarms)]);
    await client.chats.list({ count: 20_000 });
    for await (const item of await client.chats.live.list()) {
      expect(item).toBeTruthy();
    }

    vi.advanceTimersByTime(60_000);
    vi.advanceTimersByTime(60_000);
    stop();

    // The stream's messages are its two items and its end.
    expect(lines).toEqual([
      "RPC payload: sent in the last 1 min, largest first: chats.list 20 KB in 1 message, chats.live.list 3 KB in 3 messages",
    ]);
  });
});

describe("the warnings of what the host sends a window", () => {
  it("names a procedure that sends a window too much at once or in a minute", async () => {
    const { alarms, warnings } = windowAlarms({
      messageBytes: 19_000,
      minuteBytes: 41_000,
    });
    const client = served([meterPayloads(alarms)]);

    await client.chats.list({ count: 20_000 });
    for await (const item of await client.chats.live.list()) {
      expect(item).toBeTruthy();
    }
    await client.chats.list({ count: 10_000 });
    expect(warnings).toEqual([
      "RPC payload: chats.list sent 0.0 MB in one message to window 7 (1 message, 0.0 MB in the last minute)",
    ]);

    await client.chats.list({ count: 12_000 });
    expect(warnings.slice(1)).toEqual([
      "RPC payload: chats.list sent 0.0 MB in 3 messages to window 7 within a minute",
    ]);
  });

  it("counts a stream as open until it ends or its caller gives it up", async () => {
    const { alarms, warnings } = windowAlarms({ procedureStreams: 2 });
    const client = served([meterPayloads(alarms)]);

    const [ended, left] = await Promise.all([
      client.chats.live.list(),
      client.chats.live.waiting(),
    ]);
    for await (const item of ended) {
      expect(item).toBeTruthy();
    }
    await vi.waitFor(() => {
      expect(alarms.openStreams()).toBe(1);
    });
    // As a window leaves a live read: nothing more of it will come.
    await left.next();
    await left.return?.();
    await vi.waitFor(() => {
      expect(alarms.openStreams()).toBe(0);
    });
    expect(warnings).toEqual([]);

    const open = await Promise.all(
      Array.from({ length: 3 }, () => client.chats.live.waiting()),
    );
    expect(warnings).toEqual([
      "RPC streams: chats.live.waiting has 3 streams open to window 7 (3 open in all)",
    ]);
    await Promise.all(open.map((stream) => stream.return?.()));
  });
});

describe("estimatedBytes", () => {
  it("counts text by its length, binary data by its size, and keys and other values a few bytes", () => {
    expect(
      estimatedBytes({
        bytes: new Uint8Array(1_000),
        rows: [{ name: "garden" }, new Map([["k", 1]]), new Set([true])],
      }),
    ).toBe(5 + 1_000 + 4 + 4 + 6 + 1 + 8 + 8);
  });

  it("stops counting a very large value partway", () => {
    expect(estimatedBytes(Array.from({ length: 100_000 }, () => 1))).toBe(
      (50_000 - 1) * 8,
    );
  });
});

describe("callsSinceTick", () => {
  it("names a call that ran since it was last asked, and one still in flight", async () => {
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waiting = trackCallsForStalls({ next: () => held, path: ["a", "b"] });
    await trackCallsForStalls({
      next: () => Promise.resolve(),
      path: ["c"],
    });

    expect(callsSinceTick()).toEqual({
      inFlight: ["a.b"],
      ran: new Set(["a.b", "c"]),
    });
    expect(callsSinceTick()).toEqual({ inFlight: ["a.b"], ran: new Set() });
    release();
    await waiting;
    expect(callsSinceTick()).toEqual({ inFlight: [], ran: new Set(["a.b"]) });
  });
});
