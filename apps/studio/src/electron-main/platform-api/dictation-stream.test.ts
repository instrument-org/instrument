import { systemProxyFor } from "@/electron-main/lib/system-proxy";
import { type DictationStreamEvent } from "@/shared/dictation";
import { createServer } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";

import { platformApiBaseUrl } from "./base-url";
import {
  feedDictation,
  finishDictation,
  listenForDictation,
} from "./dictation-stream";
import { getToken } from "./utils";

vi.mock(import("./headers"), () => ({
  getPlatformApiHeaders: () => ({
    authorization: "Bearer test-token",
    "user-agent": "Instrument/1.4.2",
    "x-client-arch": "arm64",
    "x-client-name": "studio",
    "x-client-os-version": "15.6",
    "x-client-platform": "darwin",
    "x-client-version": "1.4.2",
  }),
}));
vi.mock(import("./utils"), () => ({ getToken: vi.fn() }));
vi.mock(import("@/electron-main/lib/system-proxy"), () => ({
  systemProxyFor: vi.fn(async () => undefined),
}));
vi.mock(import("./base-url"), () => ({ platformApiBaseUrl: vi.fn() }));

const mockGetToken = vi.mocked(getToken);
const mockPlatformApiBaseUrl = vi.mocked(platformApiBaseUrl);

/**
 * A stand-in for the API's stream route: it records what it was sent and
 * how it was asked, and answers the way `answer` says.
 */
async function fakeApi(
  answer: "refused" | "words" | ((socket: import("ws").WebSocket) => void),
  {
    busyUntil = 0,
    retryAfter = "2",
  }: {
    /** How many asks are refused first, as too many requests at once. */
    busyUntil?: number;
    retryAfter?: string;
  } = {},
) {
  const received: (number | string)[] = [];
  const asked: { headers: Record<string, unknown>; url?: string }[] = [];
  const http = createServer();
  const server = new WebSocketServer({ noServer: true });
  http.on("upgrade", (request, socket, head) => {
    asked.push({ headers: request.headers, url: request.url });
    if (asked.length <= busyUntil) {
      const body = '{"error":{"code":"concurrency-limit"}}';
      socket.end(
        `HTTP/1.1 429 Too Many Requests\r\nretry-after: ${retryAfter}\r\ncontent-length: ${body.length}\r\n\r\n${body}`,
      );
      return;
    }
    if (answer === "refused") {
      // As billing refuses before upgrading: a typed error body.
      const body = JSON.stringify({
        error: {
          code: "subscription-required",
          message: "Choose a plan to keep going.",
          reason: "no-plan",
          retryable: false,
        },
      });
      socket.end(
        `HTTP/1.1 402 Payment Required\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n${body}`,
      );
      return;
    }
    server.handleUpgrade(request, socket, head, (ws) => {
      server.emit("connection", ws, request);
    });
  });
  server.on("connection", (socket: import("ws").WebSocket) => {
    if (typeof answer === "function") {
      answer(socket);
      return;
    }
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        received.push((data as Buffer).byteLength);
        socket.send(
          JSON.stringify({ final: false, text: "Book a", type: "text" }),
        );
        return;
      }
      received.push((data as Buffer).toString());
      socket.send(
        JSON.stringify({ final: true, text: "Book a table.", type: "text" }),
      );
      socket.send(
        JSON.stringify({
          audioSeconds: 2,
          complete: true,
          reason: "stopped",
          type: "end",
        }),
      );
      socket.close(1000, "stopped");
    });
  });
  await new Promise<void>((resolve) => {
    http.listen(0, "127.0.0.1", resolve);
  });
  // `as`: listening on a port, so the address is an AddressInfo.
  const { port } = http.address() as AddressInfo;
  mockPlatformApiBaseUrl.mockReturnValue(`http://127.0.0.1:${port}`);
  return {
    asked,
    close: () =>
      new Promise((resolve) => {
        server.close();
        http.close(resolve);
      }),
    received,
  };
}

/** Runs a stream to its end, feeding it `chunks` and Stop once it opens. */
async function listen(chunks: string[], { stop = true } = {}) {
  const events: DictationStreamEvent[] = [];
  for await (const event of listenForDictation({
    language: "en",
    surface: "composer",
  })) {
    events.push(event);
    if (event.type === "open") {
      for (const chunk of chunks) {
        feedDictation(event.id, new Blob([chunk]));
      }
      if (stop) {
        finishDictation(event.id);
      }
    }
  }
  return events.map((event) =>
    event.type === "open" ? { ...event, id: "<id>" } : event,
  );
}

let api: Awaited<ReturnType<typeof fakeApi>> | undefined;

beforeEach(() => {
  mockGetToken.mockReturnValue("test-token");
});
afterEach(async () => {
  await api?.close();
  api = undefined;
});

describe("listenForDictation", () => {
  it("is unavailable without asking when signed out", async () => {
    mockGetToken.mockReturnValue(undefined);

    expect(await listen([])).toEqual([
      { failure: { kind: "signed-out" }, type: "unavailable" },
    ]);
  });

  it("streams the take in order, then Stop, and reports what was heard", async () => {
    api = await fakeApi("words");

    const events = await listen(["header", "more"]);

    expect(api.asked[0]?.url).toBe("/dictation/stream?language=en");
    expect(api.asked[0]?.headers).toMatchObject({
      authorization: "Bearer test-token",
      "x-instrument-dictation-surface": "composer",
    });
    expect(api.received).toEqual([6, 4, '{"type":"stop"}']);
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "id": "<id>",
          "type": "open",
        },
        {
          "final": false,
          "text": "Book a",
          "type": "text",
        },
        {
          "final": false,
          "text": "Book a",
          "type": "text",
        },
        {
          "final": true,
          "text": "Book a table.",
          "type": "text",
        },
        {
          "complete": true,
          "reason": "stopped",
          "type": "end",
        },
      ]
    `);
  });

  describe("refused for too many requests at once", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["clearTimeout", "setTimeout"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("asks again after the wait, when a stream still has time to open", async () => {
      api = await fakeApi("words", { busyUntil: 1 });

      const listening = listen(["take"]);
      await vi.waitFor(() => {
        expect(vi.getTimerCount()).toBe(1);
      });
      expect(api.asked).toHaveLength(1);
      vi.advanceTimersByTime(2000);

      expect((await listening).at(0)?.type).toBe("open");
      expect(api.asked).toHaveLength(2);
    });

    it("is unavailable at once when the wait is longer than that", async () => {
      api = await fakeApi("words", { busyUntil: 1, retryAfter: "5" });

      expect(await listen([])).toEqual([
        { failure: { kind: "rate-limited" }, type: "unavailable" },
      ]);
      expect(api.asked).toHaveLength(1);
    });
  });

  it("passes on billing's refusal when the API refuses the socket for it", async () => {
    api = await fakeApi("refused");

    const events = await listen([]);

    expect(events).toMatchInlineSnapshot(`
      [
        {
          "failure": {
            "kind": "billing-refused",
            "refusal": {
              "code": "subscription-required",
              "reason": "no-plan",
            },
          },
          "type": "unavailable",
        },
      ]
    `);
  });

  it("passes on an end billing's limit called mid-take", async () => {
    api = await fakeApi((socket) => {
      socket.send(
        JSON.stringify({ complete: true, reason: "limit", type: "end" }),
      );
      socket.close(1000, "");
    });

    expect(await listen([], { stop: false })).toEqual([
      { id: "<id>", type: "open" },
      { complete: true, reason: "limit", type: "end" },
    ]);
  });

  it("reports a stream that closed before its end as lost", async () => {
    api = await fakeApi((socket) => {
      socket.close(1011, "");
    });

    expect(await listen([], { stop: false })).toEqual([
      { id: "<id>", type: "open" },
      { type: "lost" },
    ]);
  });

  it("is unavailable when the API can't be reached", async () => {
    mockPlatformApiBaseUrl.mockReturnValue("http://127.0.0.1:1");

    expect(await listen([])).toEqual([
      { failure: { kind: "connection" }, type: "unavailable" },
    ]);
  });

  it("opens through the proxy the system names for the stream", async () => {
    api = await fakeApi("words");
    const proxy = await connectProxy();
    vi.mocked(systemProxyFor).mockResolvedValueOnce(proxy.uri);

    const events = await listen(["take"]);
    await proxy.close();

    const apiOrigin = new URL(mockPlatformApiBaseUrl());
    expect(vi.mocked(systemProxyFor)).toHaveBeenCalledWith(
      `ws://${apiOrigin.host}/dictation/stream?language=en`,
    );
    expect(proxy.connected).toEqual([apiOrigin.host]);
    expect(events.at(-1)).toMatchObject({ reason: "stopped", type: "end" });
  });
});

/** A proxy that tunnels CONNECT requests, keeping each target it was asked for. */
async function connectProxy() {
  const connected: string[] = [];
  const server = createServer();
  server.on("connect", (request, client, head) => {
    const target = request.url ?? "";
    connected.push(target);
    const [host = "", port = ""] = target.split(":");
    const upstream = connect(Number(port), host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  // `as`: listening on a port, so the address is an AddressInfo.
  const { port } = server.address() as AddressInfo;
  return {
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
    connected,
    uri: `http://127.0.0.1:${port}`,
  };
}
