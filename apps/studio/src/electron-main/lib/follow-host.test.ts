import { liveRead } from "@instrument-org/workspace/electron";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import {
  type HostClient,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
}));
vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));

const { followHost, hostChanges } = await import("./follow-host");
const { bindHostRun, noteHostStarted } =
  await import("./workspace-host-client");
const { emitHostEnd } = await import("./workspace-host-runs");

/**
 * One run of the host process: a stream the test feeds, until the run
 * ends. Main reaches it through the real client (`whenHostReady`), over an
 * oRPC client like the one of a run's port.
 */
class Run {
  static count = 0;
  readonly run = (Run.count += 1);
  readonly opens: number[] = [];
  private readonly sent: string[] = [];
  private failure: Error | undefined;
  private wake: (() => void) | undefined;

  readonly client = createORPCClient<HostClient>({
    call: (path, _input, { signal }) => {
      if (path.join(".") !== STREAM) {
        return Promise.resolve(undefined);
      }
      this.opens.push(this.opens.length + 1);
      return Promise.resolve(this.items(signal));
    },
  });

  push(item: string): void {
    this.sent.push(item);
    this.wake?.();
  }

  /** Ends the stream with `error`, as a run's closed link or a failure in it does. */
  fail(error: Error): void {
    this.failure = error;
    this.wake?.();
  }

  private async *items(
    signal: AbortSignal | undefined,
  ): AsyncGenerator<string> {
    this.failure = undefined;
    const stop = () => this.wake?.();
    signal?.addEventListener("abort", stop);
    try {
      while (!signal?.aborted) {
        if (this.failure !== undefined) {
          // oxlint-disable-next-line typescript/only-throw-error -- an Error, set by fail() while the loop waits
          throw this.failure;
        }
        const next = this.sent.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
      }
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }
}

/** The stream a test's run serves, whose items the test chooses. */
const STREAM = "internal.privateChats.live";

let started: Run | undefined;

/** Links and starts `run`, as main does each run of the host process. */
function start(run: Run): void {
  started = run;
  void bindHostRun({
    client: run.client,
    closed: new AbortController().signal,
    run: run.run,
    // The run here answers its first batch without reading it.
    state: {} as MainState,
  });
  noteHostStarted(run.run);
}

/** Ends the started run, whose stream fails as its link closes. */
function end(): void {
  const run = started;
  started = undefined;
  if (run) {
    emitHostEnd({ pid: 4242, reason: "crashed", run: run.run });
    run.fail(new LinkClosedError());
  }
}

/** Opens the run's stream, whose items are what the test sends. */
const openStream = async (host: HostClient, signal: AbortSignal) =>
  // Typed as the procedure's own items, which the run here never sends.
  (await host.internal.privateChats.live(undefined, {
    signal,
  })) as unknown as AsyncIterable<string>;

/** Runs what is due now, and the promises it settles, without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

let stop = new AbortController();

beforeEach(() => {
  stop = new AbortController();
  vi.useFakeTimers();
});

afterEach(() => {
  stop.abort();
  end();
  vi.useRealTimers();
});

describe("following a stream of the workspace's", () => {
  it("follows a stream that ended with its run on the next run, at once", async () => {
    const heard: string[] = [];
    const lost = vi.fn();
    const first = new Run();
    start(first);
    followHost(openStream, {
      each: (item: string) => {
        heard.push(item);
      },
      lost,
      signal: stop.signal,
      what: "a test stream",
    });
    await settle();
    first.push("before the crash");
    await settle();
    end();
    await settle();
    expect(lost).toHaveBeenCalledOnce();

    const second = new Run();
    start(second);
    await settle();
    second.push("after the restart");
    await settle();

    expect(heard).toEqual(["before the crash", "after the restart"]);
    expect([first.opens, second.opens]).toEqual([[1], [1]]);
  });

  it("follows a stream that failed in a run still up after a wait", async () => {
    const run = new Run();
    start(run);
    followHost(openStream, {
      each: () => undefined,
      signal: stop.signal,
      what: "a test stream",
    });
    await settle();
    run.fail(new Error("The stream broke"));
    await settle();
    expect(run.opens).toEqual([1]);

    await vi.advanceTimersByTimeAsync(1000);

    expect(run.opens).toEqual([1, 2]);
  });

  it("follows the next run at once, and from the first wait, where a run ended during a longer one", async () => {
    const first = new Run();
    start(first);
    followHost(openStream, {
      each: () => undefined,
      signal: stop.signal,
      what: "a test stream",
    });
    await settle();
    for (const wait of [1000, 2000, 4000]) {
      first.fail(new Error("The stream broke"));
      await vi.advanceTimersByTimeAsync(wait);
    }
    first.fail(new Error("The stream broke"));
    await settle();
    expect(first.opens).toEqual([1, 2, 3, 4]);

    end();
    const second = new Run();
    start(second);
    await settle();
    expect(second.opens).toEqual([1]);

    second.fail(new Error("The stream broke"));
    await vi.advanceTimersByTimeAsync(1000);
    expect([first.opens, second.opens]).toEqual([
      [1, 2, 3, 4],
      [1, 2],
    ]);
  });

  it("has a live read read again as a new run starts", async () => {
    const reads: number[] = [];
    let read = 0;
    start(new Run());
    const changes = await hostChanges({
      open: openStream,
      signal: stop.signal,
      what: "a test stream",
    });
    const answers = liveRead({
      changes: [changes],
      read: () => {
        read += 1;
        return read;
      },
    });
    const next = async () => {
      const answer = answers.next();
      await settle();
      reads.push((await answer).value as number);
    };
    await next();
    end();
    await settle();
    start(new Run());
    await next();

    expect(reads).toEqual([1, 2]);
  });
});
