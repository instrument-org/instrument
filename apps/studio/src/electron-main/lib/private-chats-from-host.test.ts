import { type ChatId, ChatIdSchema } from "@instrument-org/workspace/electron";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captured: unknown[] = [];
vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    captured.push(error);
  },
}));

/** What the host's `privateChats.live` has to say, run by run. */
const feeds: Feed[] = [];
vi.mock("./workspace-host-client", async (original) => ({
  ...(await original<typeof import("./workspace-host-client")>()),
  whenHostReady: () =>
    Promise.resolve({
      client: {
        internal: {
          privateChats: {
            live: (_input: undefined, { signal }: { signal: AbortSignal }) => {
              const feed = feeds.shift();
              if (!feed) {
                throw new Error("No snapshots set up for this run");
              }
              return Promise.resolve(feed.stream(signal));
            },
          },
        },
      },
      run: 1,
    }),
}));

const { emitHostEnd, emitHostRun } = await import("./workspace-host-runs");
const { followPrivateChats, isPrivateChat, onPrivateChatsForgotten } =
  await import("./private-chats-from-host");

/** One run's stream of snapshots, each sent when the test pushes it. */
class Feed {
  private failure: Error | undefined;
  private readonly sent: ChatId[][] = [];
  private wake: (() => void) | undefined;

  /** Fails the stream with `error`, as its port closing does. */
  fail(error: Error): void {
    this.failure = error;
    this.wake?.();
  }

  push(ids: ChatId[]): void {
    this.sent.push(ids);
    this.wake?.();
  }

  async *stream(signal: AbortSignal): AsyncGenerator<ChatId[]> {
    const stop = () => this.wake?.();
    signal.addEventListener("abort", stop);
    try {
      while (!signal.aborted) {
        if (this.failure) {
          throw this.failure;
        }
        const next = this.sent.shift();
        if (next) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
      }
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }
}

/** Lets what the follower has been handed land, which takes no time of its own. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

const KEPT = ChatIdSchema.parse("01kprivate0000000000000000");
const NORMAL = ChatIdSchema.parse("01knormal00000000000000000");
const grant = () => undefined;
const start = () => Promise.resolve();

let stop: () => void = () => undefined;
beforeEach(() => {
  stop = followPrivateChats();
});
afterEach(() => {
  stop();
  feeds.length = 0;
  captured.length = 0;
});

describe("which chats are private, as the host says", () => {
  it("answers private for every chat until the run's first snapshot", async () => {
    expect(isPrivateChat(NORMAL)).toBe(true);

    const feed = new Feed();
    feeds.push(feed);
    emitHostRun({ grant, pid: 10, run: 1, start });
    await settle();

    expect(isPrivateChat(NORMAL)).toBe(true);
    expect(captured).toEqual([]);
  });

  it("answers by id from the run's latest snapshot", async () => {
    const feed = new Feed();
    feeds.push(feed);
    emitHostRun({ grant, pid: 10, run: 1, start });
    feed.push([KEPT]);
    await settle();

    expect(isPrivateChat(KEPT)).toBe(true);
    expect(isPrivateChat(NORMAL)).toBe(false);

    feed.push([]);
    await settle();

    expect(isPrivateChat(KEPT)).toBe(false);
  });

  it("forgets the run's private chats when it ends, telling the private windows, until the next run's snapshot", async () => {
    const forgotten: ChatId[][] = [];
    const stopHearing = onPrivateChatsForgotten((chatIds) => {
      forgotten.push(chatIds);
    });
    const first = new Feed();
    const second = new Feed();
    feeds.push(first, second);
    emitHostRun({ grant, pid: 10, run: 1, start });
    first.push([KEPT]);
    await settle();

    emitHostEnd({ pid: 10, reason: "crashed", run: 1 });

    expect(forgotten).toEqual([[KEPT]]);
    expect(isPrivateChat(NORMAL)).toBe(true);

    emitHostRun({ grant, pid: 11, run: 2, start });
    // A snapshot the ended run's stream still had goes nowhere.
    first.push([]);
    second.push([NORMAL]);
    await settle();

    expect(isPrivateChat(KEPT)).toBe(false);
    expect(isPrivateChat(NORMAL)).toBe(true);
    expect(captured).toEqual([]);
    stopHearing();
  });

  it("reports nothing when the run's port closes before its end is told", async () => {
    const feed = new Feed();
    feeds.push(feed);
    emitHostRun({ grant, pid: 10, run: 1, start });
    feed.push([KEPT]);
    await settle();

    feed.fail(new LinkClosedError());
    await settle();
    emitHostEnd({ pid: 10, reason: "crashed", run: 1 });

    expect(captured).toEqual([]);
  });
});
