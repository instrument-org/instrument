import { captureException } from "@/client/lib/capture-exception";
import { createORPCClient } from "@orpc/client";
import { os, type RouterClient } from "@orpc/server";
import { RPCHandler } from "@orpc/server/message-port";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HostLink, WorkspaceStoppedError } from "../rpc/host-link";
import { keepListening, untilAborted } from "./keep-listening";

vi.mock("@/client/lib/capture-exception", () => ({
  captureException: vi.fn(),
}));

const controllers: AbortController[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});
const channels: MessageChannel[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    controller.abort();
  }
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
  vi.useRealTimers();
});

/** A host whose one stream sends the number of the run it reached, then nothing until it is stopped. */
const hostRouter = {
  workspace: {
    live: os.$context<{ run: number }>().handler(async function* ({
      context: { run },
      signal,
    }) {
      yield run;
      await new Promise((resolve) => {
        signal?.addEventListener("abort", resolve);
      });
    }),
  },
};

/** A run of the host serving `hostRouter`, and the page's end of a port to it. */
function hostRun(run: number) {
  const channel = new MessageChannel();
  channels.push(channel);
  new RPCHandler(hostRouter).upgrade(channel.port2, { context: { run } });
  channel.port2.start();
  return {
    /** Ends the run, as the host's process ending closes its end of the port. */
    end: () => {
      channel.port2.close();
    },
    pagePort: channel.port1,
  };
}

/** Listens to streams that each send what `streams` says, then end or throw. */
function listen(
  streams: (number | Error)[][],
  onEach: (sent: number) => Promise<void> | void,
) {
  const controller = new AbortController();
  controllers.push(controller);
  let opened = 0;
  void keepListening<number>({
    onEach,
    signal: controller.signal,
    start: async () => {
      const sends = streams[opened] ?? [];
      opened += 1;
      return (async function* () {
        for (const send of sends) {
          if (send instanceof Error) {
            throw send;
          }
          yield send;
        }
      })();
    },
  });
  return { controller, opened: () => opened };
}

describe("keepListening", () => {
  it.each([
    ["ends", [1], 0],
    ["fails", [1, new Error("reset")], 1],
  ])("opens a stream that %s again", async (_case, first, reported) => {
    const heard: number[] = [];
    listen([first, [2]], (sent) => {
      heard.push(sent);
    });
    await vi.advanceTimersByTimeAsync(600);
    expect(heard).toEqual([1, 2]);
    expect(captureException).toHaveBeenCalledTimes(reported);
  });

  it("goes on past one that could not be handled", async () => {
    const heard: number[] = [];
    const { opened } = listen([[1, 2]], (sent) => {
      if (sent === 1) {
        throw new Error("no");
      }
      heard.push(sent);
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(heard).toEqual([2]);
    expect(opened()).toBe(1);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("waits, reporting nothing, while no run of the workspace's process follows", async () => {
    const heard: number[] = [];
    const { opened } = listen(
      [[1, new WorkspaceStoppedError(new Promise(() => undefined))], [2]],
      (sent) => {
        heard.push(sent);
      },
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(heard).toEqual([1]);
    expect(opened()).toBe(1);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("listens again once a fresh host sends a port after no run of the last one followed", async () => {
    const link = new HostLink();
    const client: RouterClient<typeof hostRouter> = createORPCClient(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const controller = new AbortController();
    controllers.push(controller);
    const heard: unknown[] = [];
    void keepListening({
      onEach: (run) => {
        heard.push(run);
      },
      signal: controller.signal,
      start: (signal) => client.workspace.live(undefined, { signal }),
    });
    await vi.waitFor(() => expect(heard).toEqual([1]));

    const closed = new Promise((resolve) => {
      first.pagePort.addEventListener("close", resolve);
    });
    first.end();
    await closed;
    link.stop();
    await vi.advanceTimersByTimeAsync(5000);
    const fresh = hostRun(2);
    link.usePort(fresh.pagePort);

    await vi.waitFor(() => expect(heard).toEqual([1, 2]));
    expect(captureException).not.toHaveBeenCalled();
  });

  it("stops when aborted", async () => {
    const { controller, opened } = listen([[1]], () => {});
    controller.abort();
    await vi.advanceTimersByTimeAsync(5000);
    expect(opened()).toBe(1);
  });
});

describe("untilAborted", () => {
  it("settles at once for a signal aborted before it was asked", async () => {
    await expect(
      untilAborted(new Promise(() => undefined), AbortSignal.abort()),
    ).resolves.toBeUndefined();
  });
});
