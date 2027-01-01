import { type DictationModelStatus } from "@/shared/dictation";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ModelDownload,
  pinnedModel,
  removeStrayModels,
} from "./model-download";

const CONTENT = Buffer.alloc(3_000_000, "speech model ");
const MODEL = {
  bytes: CONTENT.length,
  name: "model.gguf",
  sha256: createHash("sha256").update(CONTENT).digest("hex"),
};

let dir: string;
let server: http.Server;
let url: string;
/** What a host does with a request. */
type Answer = (response: http.ServerResponse, from: number) => void;
/** The publisher's, the only host unless a test asks for the mirror too. */
let answer: Answer;
let mirrorAnswer: Answer;
/** The ranges the publisher was asked for. */
let ranges: (string | undefined)[];
let logged: string[];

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

const notThere: Answer = (response) => {
  response.writeHead(404);
  response.end();
};
/** The right size and the wrong bytes. */
const sendWrong: Answer = (response, from) => {
  response.writeHead(from > 0 ? 206 : 200);
  response.end(Buffer.alloc(CONTENT.length - from));
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "dictation-model-"));
  ranges = [];
  logged = [];
  answer = sendAll;
  mirrorAnswer = notThere;
  server = http.createServer((request, response) => {
    const { range } = request.headers;
    const from = Number(/^bytes=(\d+)-$/.exec(range ?? "")?.[1] ?? 0);
    if (request.url === "/mirror") {
      mirrorAnswer(response, from);
    } else {
      ranges.push(range);
      answer(response, from);
    }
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
    log: (line) => {
      logged.push(line);
    },
    model: { ...MODEL, urls: [url] },
    onChange: () => undefined,
    ...options,
  });
}

const openWithMirror = () =>
  open({ model: { ...MODEL, urls: [`${url}mirror`, url] } });

const files = async () => (await fs.readdir(dir)).toSorted();

describe("ModelDownload", () => {
  it("picks a stopped download up where it was, in a later run too", async () => {
    answer = sendUpTo(2_000_000);
    const first = open();
    expect(await first.download()).toBe(false);
    expect(await first.status()).toEqual({
      kind: "stopped",
      reason: "interrupted",
    });
    answer = sendAll;
    const next = open();
    // Shown, so it can be finished or canceled.
    expect(await next.status()).toEqual({
      kind: "stopped",
      reason: "unfinished",
    });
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
      reason: "interrupted",
    });
  });

  it("says it is waiting while nothing arrives, and stops saying so once more does", async () => {
    let more: () => void = () => undefined;
    answer = (response) => {
      response.writeHead(200);
      response.write(CONTENT.subarray(0, 1_000_000));
      more = () => response.end(CONTENT.subarray(1_000_000));
    };
    const seen: DictationModelStatus[] = [];
    const model = open({
      onChange: () => {
        void model.status().then((status) => seen.push(status));
      },
      waitAfterMs: 20,
    });
    const download = model.download();
    await vi.waitFor(() => {
      expect(seen.at(-1)).toEqual({
        kind: "downloading",
        receivedMb: 1,
        waiting: true,
      });
    });
    more();
    expect(await download).toBe(true);
    expect(await model.status()).toEqual({ kind: "ready" });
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

describe("a model the engine could not load", () => {
  it.each([
    [
      "damaged",
      () => fs.writeFile(path.join(dir, MODEL.name), Buffer.alloc(MODEL.bytes)),
    ],
    ["deleted", () => fs.rm(path.join(dir, MODEL.name))],
  ])("is offered again when its file was %s", async (_how, harm) => {
    const download = open();
    await download.download();
    await harm();
    await download.recheck();
    expect(await download.status()).toEqual({ kind: "absent" });
    expect(await download.download()).toBe(true);
    await download.recheck();
    expect(await download.status()).toEqual({ kind: "ready" });
    expect(await files()).toEqual(["model.gguf"]);
  });
});

it("keeps a model downloaded again after a removal that could not finish", async () => {
  const model = open();
  await model.download();
  await model.remove(() => Promise.reject(new Error("in use")));
  expect(await files()).toContain("model.gguf.removing");
  expect(await model.download()).toBe(true);
  expect(await open().status()).toEqual({ kind: "ready" });
});

it("downloads again after a removal nothing ever let go of", async () => {
  const model = open({ releaseWaitMs: 20 });
  await model.download();
  void model.remove(() => new Promise(() => undefined));
  await vi.waitFor(async () => {
    expect(await model.status()).toEqual({ kind: "absent" });
  });
  expect(await model.download()).toBe(true);
});

describe("ModelDownload with a mirror", () => {
  it("goes to the publisher when the mirror lacks the file", async () => {
    expect(await openWithMirror().download()).toBe(true);
    expect(logged).toEqual([expect.stringContaining("failed: HTTP 404")]);
  });

  it("goes on at the publisher from where the mirror was cut off", async () => {
    mirrorAnswer = sendUpTo(2_000_000);
    expect(await openWithMirror().download()).toBe(true);
    expect(ranges).toEqual(["bytes=2000000-"]);
  });

  it("starts over at the publisher when the mirror's bytes are wrong", async () => {
    mirrorAnswer = sendWrong;
    expect(await openWithMirror().download()).toBe(true);
    expect(ranges).toEqual([undefined]);
    expect(await files()).toEqual(["model.gguf"]);
  });

  it("asks the publisher for the whole file when the mirror's part of it was wrong", async () => {
    mirrorAnswer = (response) => {
      response.writeHead(200);
      response.end(Buffer.alloc(2_000_000));
    };
    expect(await openWithMirror().download()).toBe(true);
    expect(ranges).toEqual(["bytes=2000000-", undefined]);
  });

  it("stops when neither host gives the file, keeping what arrived", async () => {
    mirrorAnswer = sendUpTo(1_000_000);
    answer = notThere;
    const model = openWithMirror();
    expect(await model.download()).toBe(false);
    expect(await model.status()).toEqual({
      kind: "stopped",
      reason: "interrupted",
    });
    expect(await files()).toEqual(["model.gguf.part"]);
    // The mirror's cut-off, the publisher's 404 and the end of it.
    expect(logged).toHaveLength(3);
  });

  it("stops when both hosts send wrong bytes, asking each once", async () => {
    mirrorAnswer = sendWrong;
    answer = sendWrong;
    expect(await openWithMirror().download()).toBe(false);
    expect(ranges).toEqual([undefined]);
    expect(await files()).toEqual([]);
  });

  it("can be canceled at the publisher", async () => {
    mirrorAnswer = sendUpTo(1_000_000);
    answer = (response) => {
      response.writeHead(206);
      response.write(CONTENT.subarray(1_000_000, 2_000_000));
    };
    const model = openWithMirror();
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

  it("tries no other host once canceled at the mirror", async () => {
    mirrorAnswer = goQuietAt(1_000_000);
    const model = openWithMirror();
    const download = model.download();
    await vi.waitFor(async () => {
      expect(await model.status()).toEqual({
        kind: "downloading",
        receivedMb: 1,
      });
    });
    await model.cancel();
    expect(await download).toBe(false);
    expect(ranges).toEqual([]);
    // Only that the download stopped: no host failed.
    expect(logged).toHaveLength(1);
  });
});

it("deletes files of models this build doesn't pin, and none of those it does", async () => {
  const kept = [
    pinnedModel("english").name,
    `${pinnedModel("european").name}.part`,
  ];
  for (const name of [...kept, "older-model-1234abcd.gguf"]) {
    await fs.writeFile(path.join(dir, name), "");
  }
  await removeStrayModels(dir);
  expect(await files()).toEqual(kept.toSorted());
});
