import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type HostPort, serveHostPort } from "./host";
import { watchParent } from "./watch-parent";
import {
  HOST_ERROR,
  HOST_PROTOCOL_VERSION,
  type HostPing,
  type HostResponse,
} from "./protocol";

const load: HostPing = {
  eventLoopDelayMaxMs: 12,
  heapUsedBytes: 4096,
  inspecting: false,
};

/** A port that hands the host each message a test sends, and keeps its answers. */
function fakePort({
  onStart = () => Promise.resolve(),
}: { onStart?: () => Promise<void> } = {}) {
  const answers: HostResponse[] = [];
  let deliver: (event: { data: unknown }) => void = () => undefined;
  const port: HostPort = {
    close: () => undefined,
    on: (
      event: "close" | "message",
      listener: (event: { data: unknown }) => void,
    ) => {
      if (event === "message") {
        deliver = listener;
      }
    },
    postMessage: (message) => {
      answers.push(message);
    },
    start: () => undefined,
  };
  const onShutdown = vi.fn();
  const onStarted = vi.fn(onStart);
  serveHostPort(port, {
    build: "1.0.0",
    loadedAt: 1500,
    nonce: "granted",
    onClose: () => undefined,
    onShutdown,
    onStart: onStarted,
    pid: 42,
    ping: () => load,
    processStartedAt: 1000,
    run: 3,
  });
  return {
    answers,
    onShutdown,
    onStarted,
    send: (data: unknown) => {
      deliver({ data });
    },
  };
}

const hello = (
  params: { build?: string; nonce?: string; protocolVersion?: number } = {},
) => ({
  id: 1,
  jsonrpc: "2.0",
  method: "hello",
  params: {
    build: "1.0.0",
    client: "test",
    nonce: "granted",
    protocolVersion: HOST_PROTOCOL_VERSION,
    ...params,
  },
});
const shutdown = { id: 2, jsonrpc: "2.0", method: "shutdown" };
const ping = { id: 3, jsonrpc: "2.0", method: "ping" };
const start = (id: number) => ({ id, jsonrpc: "2.0", method: "start" });

describe("the workspace host's port", () => {
  it("answers hello with its pid, its run, when it started and loaded, and the nonce the port was granted with", () => {
    const port = fakePort();
    port.send(hello());
    expect(port.answers).toEqual([
      {
        id: 1,
        jsonrpc: "2.0",
        result: {
          build: "1.0.0",
          loadedAt: 1500,
          nonce: "granted",
          pid: 42,
          processStartedAt: 1000,
          protocolVersion: HOST_PROTOCOL_VERSION,
          run: 3,
        },
      },
    ]);
  });

  it("refuses hello from another build than its own, and answers nothing after", () => {
    const port = fakePort();
    port.send(hello({ build: "1.0.1" }));
    port.send(ping);
    expect(port.answers).toEqual([
      expect.objectContaining({
        error: expect.objectContaining({ code: HOST_ERROR.buildMismatch }),
        id: 1,
      }),
      expect.objectContaining({
        error: expect.objectContaining({ code: HOST_ERROR.helloFirst }),
      }),
    ]);
  });

  it("answers ping after hello, with how the host has been", () => {
    const port = fakePort();
    port.send(ping);
    port.send(hello());
    port.send(ping);
    expect(port.answers).toEqual([
      expect.objectContaining({
        error: expect.objectContaining({ code: HOST_ERROR.helloFirst }),
      }),
      expect.objectContaining({ id: 1 }),
      { id: 3, jsonrpc: "2.0", result: load },
    ]);
    expect(port.onShutdown).not.toHaveBeenCalled();
  });

  it("starts the workspace on the first start only, answering it once started", async () => {
    let started: () => void = () => undefined;
    const port = fakePort({
      onStart: () =>
        new Promise((resolve) => {
          started = resolve;
        }),
    });
    port.send(hello());
    port.send(start(4));
    port.send(start(5));
    expect(port.onStarted).toHaveBeenCalledOnce();
    expect(port.answers.slice(1)).toEqual([
      expect.objectContaining({
        error: expect.objectContaining({ code: HOST_ERROR.startedAlready }),
        id: 5,
      }),
    ]);
    started();
    await vi.waitFor(() => {
      expect(port.answers.slice(2)).toEqual([
        { id: 4, jsonrpc: "2.0", result: null },
      ]);
    });
    expect(port.onShutdown).not.toHaveBeenCalled();
  });

  it("answers a start that failed with the error as it crosses", async () => {
    const port = fakePort({
      onStart: () => Promise.reject(new Error("No workspace folder")),
    });
    port.send(hello());
    port.send(start(4));
    await vi.waitFor(() => {
      expect(port.answers.slice(1)).toEqual([
        {
          error: {
            code: HOST_ERROR.startFailed,
            data: expect.objectContaining({ value: "No workspace folder" }),
            message: "The workspace did not start",
          },
          id: 4,
          jsonrpc: "2.0",
        },
      ]);
    });
  });

  it.each([
    ["another port's nonce", { nonce: "stolen" }, HOST_ERROR.badNonce],
    [
      "another protocol version",
      { protocolVersion: HOST_PROTOCOL_VERSION + 1 },
      HOST_ERROR.protocolMismatch,
    ],
  ])("refuses hello with %s, and shutdown after it", (_, params, code) => {
    const port = fakePort();
    port.send(hello(params));
    port.send(shutdown);
    expect(
      port.answers.map((answer) => "error" in answer && answer.error.code),
    ).toEqual([code, HOST_ERROR.helloFirst]);
    expect(port.onShutdown).not.toHaveBeenCalled();
  });

  it("shuts down when asked after hello", () => {
    const port = fakePort();
    port.send(hello());
    port.send(shutdown);
    expect(port.onShutdown).toHaveBeenCalledOnce();
  });
});

describe("the workspace host's watch on main", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.skipIf(process.platform === "win32")(
    "ends the host once it is handed to another parent",
    () => {
      let parent = 7;
      const exit = vi.fn();
      watchParent({
        exit,
        intervalMs: 1000,
        isAlive: () => true,
        parentOf: () => parent,
        parentPid: 7,
      });
      vi.advanceTimersByTime(5000);
      expect(exit).not.toHaveBeenCalled();
      parent = 1;
      vi.advanceTimersByTime(1000);
      expect(exit).toHaveBeenCalledOnce();
    },
  );

  it("ends the host once main's pid no longer answers", () => {
    let alive = true;
    const exit = vi.fn();
    watchParent({
      exit,
      intervalMs: 1000,
      isAlive: () => alive,
      parentOf: () => 7,
      parentPid: 7,
    });
    vi.advanceTimersByTime(5000);
    expect(exit).not.toHaveBeenCalled();
    alive = false;
    vi.advanceTimersByTime(1000);
    expect(exit).toHaveBeenCalledOnce();
  });
});
