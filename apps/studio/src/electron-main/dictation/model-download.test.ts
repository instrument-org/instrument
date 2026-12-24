import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModelDownload } from "./model-download";

const CONTENT = Buffer.alloc(3_000_000, "speech model ");
const MODEL = {
  bytes: CONTENT.length,
  name: "model.gguf",
  sha256: createHash("sha256").update(CONTENT).digest("hex"),
};

let dir: string;
let server: http.Server;
let url: string;
/** What the host does with a request; the ranges it was asked for. */
let answer: (response: http.ServerResponse, from: number) => void;
let ranges: (string | undefined)[];

const sendAll = (response: http.ServerResponse, from: number) => {
  response.writeHead(from > 0 ? 206 : 200);
  response.end(CONTENT.subarray(from));
};
/** Sends some of it and ends there. */
const sendUpTo = (end: number) => (response: http.ServerResponse) => {
  response.writeHead(200);
  response.end(CONTENT.subarray(0, end));
};
/** Sends some of it and goes quiet, as a lost connection does. */
const goQuietAt = (end: number) => (response: http.ServerResponse) => {
  response.writeHead(200);
  response.write(CONTENT.subarray(0, end));
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "dictation-model-"));
  ranges = [];
  answer = sendAll;
  server = http.createServer((request, response) => {
    const { range } = request.headers;
    ranges.push(range);
    answer(response, Number(/^bytes=(\d+)-$/.exec(range ?? "")?.[1] ?? 0));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  // `as`: a server listening on a port has an address of this kind.
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(async () => {
  server.closeAllConnections();
  server.close();
  await fs.rm(dir, { force: true, recursive: true });
});

function open(
  options: Partial<ConstructorParameters<typeof ModelDownload>[0]> = {},
) {
  return new ModelDownload({
    dir,
    freeBytes: () => Promise.resolve(10_000_000_000),
    log: () => undefined,
    model: { ...MODEL, url },
    onChange: () => undefined,
    ...options,
  });
}

const files = async () => (await fs.readdir(dir)).toSorted();

describe("ModelDownload", () => {
  it("picks a stopped download up where it was, in a later run too", async () => {
    answer = sendUpTo(2_000_000);
    const first = open();
    expect(await first.download()).toBe(false);
    expect(await first.status()).toEqual({
      kind: "stopped",
      reason: "connection",
    });
    answer = sendAll;
    const next = open();
    expect(await next.status()).toEqual({ kind: "absent" });
    expect(await next.download()).toBe(true);
    expect(ranges).toEqual([undefined, "bytes=2000000-"]);
    expect(await files()).toEqual(["model.gguf"]);
    expect(await open().status()).toEqual({ kind: "ready" });
  });

  it("stops once the host has sent nothing for a while", async () => {
    answer = goQuietAt(1_000_000);
    const model = open({ stallMs: 100 });
    expect(await model.download()).toBe(false);
    expect(await model.status()).toEqual({
      kind: "stopped",
      reason: "connection",
    });
  });

  it("starts over when the host sends the whole file again", async () => {
    answer = sendUpTo(1_000_000);
    const model = open();
    await model.download();
    answer = (response) => {
      sendAll(response, 0);
    };
    expect(await model.download()).toBe(true);
  });

  it("never keeps bytes with another sum", async () => {
    answer = (response) => {
      response.end(Buffer.alloc(CONTENT.length));
    };
    const model = open();
    expect(await model.download()).toBe(false);
    expect(await files()).toEqual([]);
  });

  it("asks for room before it downloads anything", async () => {
    const model = open({ freeBytes: () => Promise.resolve(50_000_000) });
    expect(await model.download()).toBe(false);
    expect(await model.status()).toEqual({
      kind: "stopped",
      needsMb: 200,
      reason: "space",
    });
    expect(ranges).toEqual([]);
  });

  it("deletes what arrived when it is canceled", async () => {
    answer = goQuietAt(2_000_000);
    const model = open();
    const download = model.download();
    await vi.waitFor(async () => {
      expect(await model.status()).toEqual({
        kind: "downloading",
        receivedMb: 2,
      });
    });
    await model.cancel();
    expect(await download).toBe(false);
    expect(await model.status()).toEqual({ kind: "absent" });
    expect(await files()).toEqual([]);
  });

  it("counts a cancel that comes before the download has begun", async () => {
    const model = open();
    const download = model.download();
    await model.cancel();
    expect(await download).toBe(false);
    expect(await model.status()).toEqual({ kind: "absent" });
    expect(await files()).toEqual([]);
  });

  it("is gone at once when removed, and deleted once the engine lets go", async () => {
    const model = open();
    await model.download();
    let release: () => void = () => undefined;
    const removed = model.remove(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await vi.waitFor(async () => {
      expect(await model.status()).toEqual({ kind: "absent" });
    });
    expect(await files()).toContain("model.gguf");
    // The app ends before the engine did: the next run finishes it.
    expect(await open().status()).toEqual({ kind: "absent" });
    expect(await files()).toEqual([]);
    release();
    await removed;
  });
});
