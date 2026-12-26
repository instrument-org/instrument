import { beforeEach, describe, expect, it, vi } from "vitest";

import { isPrivateAddress } from "@instrument-org/shared/private-address";
import {
  fetchRemoteImage,
  forgetRemoteImages,
  type Hop,
  remoteImageResponse,
  type RemoteImageDeps,
} from "./remote-images";

vi.mock("electron", () => ({ app: { getPath: () => "" } }));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function hop(answer: Partial<Hop> & { status: number }): Hop {
  return {
    body: (async function* () {
      yield PNG;
    })(),
    cancel: vi.fn(),
    contentLength: undefined,
    contentType: answer.status === 200 ? "image/png" : undefined,
    location: undefined,
    ...answer,
  };
}

/**
 * A network of names and answers, recording which address each request was
 * connected to, so nothing here reaches a real host.
 */
function network(
  names: Record<string, string[]>,
  answers: Record<string, Hop>,
) {
  const connected: string[] = [];
  const deps: RemoteImageDeps = {
    get: ({ address, url }) => {
      connected.push(`${address} ${url.href}`);
      const answer = answers[url.href];
      return answer
        ? Promise.resolve(answer)
        : Promise.reject(new Error("no such page"));
    },
    resolve: (host) => Promise.resolve(names[host] ?? []),
  };
  return { connected, deps };
}

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "127.1.2.3",
    "10.0.0.5",
    "172.16.4.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "[::1]",
    "fe80::1%en0",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "0:0:0:0:0:ffff:a00:1",
    "::ffff:169.254.169.254",
    "not an address",
  ])("refuses %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946", "1.1.1.1"])(
    "allows %s",
    (address) => {
      expect(isPrivateAddress(address)).toBe(false);
    },
  );
});

describe("fetchRemoteImage", () => {
  it("connects to the address it checked", async () => {
    const { connected, deps } = network(
      { "example.test": ["93.184.216.34"] },
      { "https://example.test/a.png": hop({ status: 200 }) },
    );
    const result = await fetchRemoteImage("https://example.test/a.png", deps);
    expect(result.ok).toBe(true);
    expect(connected).toEqual(["93.184.216.34 https://example.test/a.png"]);
  });

  it.each([
    ["a loopback address", "https://127.0.0.1/a.png"],
    ["a private address", "https://10.1.2.3/a.png"],
    ["the metadata address", "https://169.254.169.254/latest/meta-data"],
    ["IPv6 loopback", "https://[::1]/a.png"],
    ["a mapped loopback address", "https://[::ffff:127.0.0.1]/a.png"],
    ["a name for loopback", "https://localhost.test/a.png"],
    ["a name with one private answer", "https://mixed.test/a.png"],
    ["plain http", "http://example.test/a.png"],
  ])("refuses %s, connecting nowhere", async (_, source) => {
    const { connected, deps } = network(
      {
        "example.test": ["93.184.216.34"],
        "localhost.test": ["127.0.0.1"],
        "mixed.test": ["93.184.216.34", "192.168.0.2"],
      },
      {},
    );
    const result = await fetchRemoteImage(source, deps);
    expect(result.ok).toBe(false);
    expect(connected).toEqual([]);
  });

  it("refuses a redirect to loopback before following it", async () => {
    const { connected, deps } = network(
      { "example.test": ["93.184.216.34"], "inside.test": ["127.0.0.1"] },
      {
        "https://example.test/a.png": hop({
          location: "https://inside.test/admin",
          status: 302,
        }),
      },
    );
    const result = await fetchRemoteImage("https://example.test/a.png", deps);
    expect(result.ok).toBe(false);
    expect(connected).toEqual(["93.184.216.34 https://example.test/a.png"]);
  });

  it("follows a redirect to another public host", async () => {
    const { connected, deps } = network(
      { "cdn.test": ["1.1.1.1"], "example.test": ["93.184.216.34"] },
      {
        "https://cdn.test/a.png": hop({ status: 200 }),
        "https://example.test/a.png": hop({
          location: "https://cdn.test/a.png",
          status: 301,
        }),
      },
    );
    const result = await fetchRemoteImage("https://example.test/a.png", deps);
    expect(result.ok).toBe(true);
    expect(connected).toHaveLength(2);
  });

  it("refuses a redirect to plain http", async () => {
    const { deps } = network(
      { "example.test": ["93.184.216.34"] },
      {
        "https://example.test/a.png": hop({
          location: "http://example.test/a.png",
          status: 302,
        }),
      },
    );
    expect(
      (await fetchRemoteImage("https://example.test/a.png", deps)).ok,
    ).toBe(false);
  });

  it.each([
    ["a page", { contentType: "text/html", status: 200 }],
    ["an error", { contentType: "image/png", status: 500 }],
    ["one too large", { contentLength: 50 * 1024 * 1024, status: 200 }],
  ])("refuses %s", async (_, answer) => {
    const { deps } = network(
      { "example.test": ["93.184.216.34"] },
      { "https://example.test/a.png": hop(answer) },
    );
    expect(
      (await fetchRemoteImage("https://example.test/a.png", deps)).ok,
    ).toBe(false);
  });
});

describe("remoteImageResponse", () => {
  beforeEach(() => {
    forgetRemoteImages();
  });

  const deps = () =>
    network(
      { "example.test": ["93.184.216.34"] },
      { "https://example.test/a.png": hop({ status: 200 }) },
    );

  it("draws a web image for a file without the download mark", async () => {
    const { connected, deps: unmarkedDeps } = deps();
    const response = await remoteImageResponse(
      "/notes/mine.md",
      "https://example.test/a.png",
      { deps: unmarkedDeps, isDownloaded: () => Promise.resolve(false) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(connected).toHaveLength(1);
  });

  it("refuses a file with the download mark, fetching nothing", async () => {
    const { connected, deps: markedDeps } = deps();
    const response = await remoteImageResponse(
      "/Downloads/theirs.md",
      "https://example.test/a.png",
      { deps: markedDeps, isDownloaded: () => Promise.resolve(true) },
    );
    expect(response.status).toBe(403);
    expect(connected).toEqual([]);
  });
});
