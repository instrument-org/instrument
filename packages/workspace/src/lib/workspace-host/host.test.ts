import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type HostPort, serveHostPort, watchParent } from "./host";
import {
  HOST_ERROR,
  HOST_PROTOCOL_VERSION,
  type HostResponse,
} from "./protocol";

/** A port that hands the host each message a test sends, and keeps its answers. */
function fakePort() {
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
  serveHostPort(port, {
    build: "1.0.0",
    nonce: "granted",
    onClose: () => undefined,
    onShutdown,
    pid: 42,
  });
  return {
    answers,
    onShutdown,
    send: (data: unknown) => {
      deliver({ data });
    },
  };
}

const hello = (params: { nonce?: string; protocolVersion?: number } = {}) => ({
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

describe("the workspace host's port", () => {
  it("answers hello with its pid and the nonce the port was granted with", () => {
    const port = fakePort();
    port.send(hello());
    expect(port.answers).toEqual([
      {
        id: 1,
        jsonrpc: "2.0",
        result: {
          build: "1.0.0",
          nonce: "granted",
          pid: 42,
          protocolVersion: HOST_PROTOCOL_VERSION,
        },
      },
    ]);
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
