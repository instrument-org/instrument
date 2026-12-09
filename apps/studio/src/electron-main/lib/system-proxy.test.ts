import type { Dispatcher } from "undici";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

const {
  createSystemProxyDispatcher,
  RESOLVE_TIMEOUT_MS,
  ROUTE_TTL_MS,
  routeFromPac,
} = await import("./system-proxy");

describe("routeFromPac", () => {
  it.each([
    ["DIRECT", { kind: "direct" }, []],
    ["PROXY corp:8080", { kind: "proxy", uri: "http://corp:8080" }, []],
    ["HTTPS corp:443", { kind: "proxy", uri: "https://corp" }, []],
    ["PROXY a:1; PROXY b:2; DIRECT", { kind: "proxy", uri: "http://a:1" }, []],
    ["SOCKS5 s:1080", { kind: "direct" }, ["SOCKS5"]],
    [
      "SOCKS s:1080; PROXY b:2",
      { kind: "proxy", uri: "http://b:2" },
      ["SOCKS"],
    ],
    ["PROXY", { kind: "direct" }, ["PROXY"]],
    ["", { kind: "direct" }, []],
  ])("%j", (result, route, passedOver) => {
    expect(routeFromPac(result)).toEqual({ passedOver, route });
  });
});

const handler = {} as Dispatcher.DispatchHandler;

function fakeDispatcher() {
  return { dispatch: vi.fn(() => true) };
}

function setUp(resolveProxy: (url: string) => Promise<string> | undefined) {
  const direct = fakeDispatcher();
  const proxy = fakeDispatcher();
  const makeProxyAgent = vi.fn(async (_uri: string) => proxy as never);
  const resolve = vi.fn(resolveProxy);
  let time = 0;
  const dispatcher = createSystemProxyDispatcher({
    direct: direct as never,
    log: () => {},
    makeProxyAgent,
    now: () => time,
    resolveProxy: resolve,
  });
  return {
    advance: (ms: number) => (time += ms),
    direct,
    dispatcher,
    makeProxyAgent,
    proxy,
    resolve,
    send: (origin: string) =>
      dispatcher.dispatch({ method: "GET", origin, path: "/" }, handler),
  };
}

describe("createSystemProxyDispatcher", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hands a DIRECT origin to the original dispatcher, at once once known", async () => {
    const { direct, resolve, send } = setUp(async () => "DIRECT");
    send("https://api.example.com");
    await vi.waitFor(() => expect(direct.dispatch).toHaveBeenCalledTimes(1));
    send("https://api.example.com");
    expect(direct.dispatch).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("https://api.example.com/");
  });

  it("sends a proxied origin through one agent for its proxy", async () => {
    const { direct, makeProxyAgent, proxy, send } = setUp(
      async () => "PROXY corp:8080; DIRECT",
    );
    send("https://api.example.com");
    send("https://other.example.com");
    await vi.waitFor(() => expect(proxy.dispatch).toHaveBeenCalledTimes(2));
    expect(makeProxyAgent).toHaveBeenCalledExactlyOnceWith("http://corp:8080");
    expect(direct.dispatch).not.toHaveBeenCalled();
  });

  it("asks again once an answer is stale", async () => {
    const { advance, direct, resolve, send } = setUp(async () => "DIRECT");
    send("https://api.example.com");
    await vi.waitFor(() => expect(direct.dispatch).toHaveBeenCalledTimes(1));
    advance(ROUTE_TTL_MS);
    send("https://api.example.com");
    await vi.waitFor(() => expect(direct.dispatch).toHaveBeenCalledTimes(2));
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a failed lookup", () => Promise.reject(new Error("no PAC"))],
    [
      "a lookup that throws",
      () => {
        throw new Error("no session");
      },
    ],
    ["no one to ask yet", () => undefined],
  ])("goes direct on %s, and asks again next time", async (_, answer) => {
    const { direct, resolve, send } = setUp(answer);
    send("https://api.example.com");
    await vi.waitFor(() => expect(direct.dispatch).toHaveBeenCalledTimes(1));
    send("https://api.example.com");
    await vi.waitFor(() => expect(direct.dispatch).toHaveBeenCalledTimes(2));
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("goes direct when the lookup is slow, and keeps its late answer", async () => {
    vi.useFakeTimers();
    let answer = (_: string) => {};
    const { direct, proxy, resolve, send } = setUp(
      () => new Promise((settle) => (answer = settle)),
    );
    send("https://api.example.com");
    await vi.advanceTimersByTimeAsync(RESOLVE_TIMEOUT_MS);
    expect(direct.dispatch).toHaveBeenCalledTimes(1);
    answer("PROXY corp:8080");
    await vi.advanceTimersByTimeAsync(0);
    send("https://api.example.com");
    await vi.advanceTimersByTimeAsync(0);
    expect(proxy.dispatch).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("goes direct when the proxy agent can't be made", async () => {
    const { direct, makeProxyAgent, send } = setUp(async () => "PROXY corp:1");
    makeProxyAgent.mockRejectedValueOnce(new Error("no undici"));
    send("https://api.example.com");
    await vi.waitFor(() => expect(direct.dispatch).toHaveBeenCalledTimes(1));
  });

  it("never asks about loopback", () => {
    const { direct, resolve, send } = setUp(async () => "PROXY corp:8080");
    send("http://127.0.0.1:4100");
    send("http://localhost:4100");
    send("http://[::1]:4100");
    expect(direct.dispatch).toHaveBeenCalledTimes(3);
    expect(resolve).not.toHaveBeenCalled();
  });
});
