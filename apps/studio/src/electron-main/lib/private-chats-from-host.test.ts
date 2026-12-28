import { type ChatId, ChatIdSchema } from "@instrument-org/workspace/schemas";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import {
  type HostClient,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
}));

let host: typeof import("./workspace-host-client");
let runs: typeof import("./workspace-host-runs");
let chats: typeof import("./private-chats-from-host");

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

/** Starts run `run`, whose private chats are what `feed` is sent. */
async function start(run: number, feed: Feed): Promise<void> {
  void host.bindHostRun({
    client: createORPCClient<HostClient>({
      call: (path, _input, { signal = new AbortController().signal }) =>
        Promise.resolve(
          path.join(".") === "internal.privateChats.live"
            ? feed.stream(signal)
            : undefined,
        ),
    }),
    closed: new AbortController().signal,
    run,
    // The run here answers its first batch without reading it.
    state: {} as MainState,
  });
  host.noteHostStarted(run);
  await settle();
}
const end = (run: number) => {
  runs.emitHostEnd({ pid: 10, reason: "crashed", run });
};

beforeEach(async () => {
  vi.resetModules();
  host = await import("./workspace-host-client");
  runs = await import("./workspace-host-runs");
  chats = await import("./private-chats-from-host");
  chats.followPrivateChats();
});

describe("which chats are private, as the host says", () => {
  it("answers private for every chat until the run's first snapshot, then by its latest", async () => {
    expect(chats.isPrivateChat(NORMAL)).toBe(true);
    const feed = new Feed();
    await start(1, feed);
    expect(chats.isPrivateChat(NORMAL)).toBe(true);

    feed.push([KEPT]);
    await settle();
    expect(chats.isPrivateChat(KEPT)).toBe(true);
    expect(chats.isPrivateChat(NORMAL)).toBe(false);

    feed.push([]);
    await settle();
    expect(chats.isPrivateChat(KEPT)).toBe(false);
  });

  it("answers private for every chat from the run's end, whatever its stream still had, until the next run's snapshot", async () => {
    const first = new Feed();
    await start(1, first);
    first.push([]);
    await settle();
    expect(chats.isPrivateChat(NORMAL)).toBe(false);

    end(1);
    expect(chats.isPrivateChat(NORMAL)).toBe(true);

    first.push([]);
    await settle();
    expect(chats.isPrivateChat(NORMAL)).toBe(true);

    first.fail(new LinkClosedError());
    const second = new Feed();
    await start(2, second);
    expect(chats.isPrivateChat(NORMAL)).toBe(true);

    second.push([KEPT]);
    await settle();
    expect(chats.isPrivateChat(NORMAL)).toBe(false);
  });

  it("answers private for every chat once the stream fails in a run still up", async () => {
    const feed = new Feed();
    await start(1, feed);
    feed.push([]);
    await settle();

    feed.fail(new Error("The stream broke"));
    await settle();

    expect(chats.isPrivateChat(NORMAL)).toBe(true);
  });

  it("tells the private windows the chats that ended with the run, where its port closed before its end was told", async () => {
    const forgotten: ChatId[][] = [];
    chats.onPrivateChatsForgotten((chatIds) => {
      forgotten.push(chatIds);
    });
    const feed = new Feed();
    await start(1, feed);
    feed.push([KEPT]);
    await settle();

    feed.fail(new LinkClosedError());
    await settle();
    expect(forgotten).toEqual([]);
    end(1);

    expect(forgotten).toEqual([[KEPT]]);
  });
});
