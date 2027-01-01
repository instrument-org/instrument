import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { downloadPinned } from "./pinned-download";

const PINNED = Buffer.from("the pinned build ".repeat(4096));
const SHA256 = createHash("sha256").update(PINNED).digest("hex");

describe("downloadPinned", () => {
  let server: Server;
  let base = "";
  let dir = "";
  const requested: string[] = [];
  /** Where each request asked to go on from, 0 for the whole file. */
  const starts: number[] = [];

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "pinned-download-"));
    server = createServer((request, response) => {
      requested.push(request.url ?? "");
      const start = Number(
        /^bytes=(\d+)-$/.exec(request.headers.range ?? "")?.[1] ?? 0,
      );
      starts.push(start);
      switch (request.url) {
        case "/ranged": {
          response.writeHead(start >= PINNED.length ? 416 : 206);
          response.end(PINNED.subarray(start));
          return;
        }
        case "/pinned": {
          response.end(PINNED);
          return;
        }
        case "/other-bytes": {
          response.end(Buffer.from("something else"));
          return;
        }
        case "/stalls": {
          response.writeHead(200, { "content-length": PINNED.length });
          response.write(PINNED.subarray(0, 1000));
          return;
        }
        case "/slow": {
          // Longer in all than a host may be quiet, in pieces closer together.
          response.writeHead(200, { "content-length": PINNED.length });
          const piece = Math.ceil(PINNED.length / 10);
          const send = (from: number) => {
            if (from >= PINNED.length) {
              response.end();
              return;
            }
            response.write(PINNED.subarray(from, from + piece));
            setTimeout(send, 100, from + piece);
          };
          send(0);
          return;
        }
        case "/cut-off": {
          response.writeHead(200, { "content-length": PINNED.length });
          response.write(PINNED.subarray(0, 1000), () => {
            response.destroy();
          });
          return;
        }
        default: {
          response.statusCode = 404;
          response.end();
        }
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(dir, { force: true, recursive: true });
  });

  /** A port nothing listens on. */
  const unreachable = async () => {
    const closed = createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, "127.0.0.1", resolve),
    );
    const address = closed.address();
    await new Promise((resolve) => closed.close(resolve));
    return `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/pinned`;
  };

  it.each([
    ["answers 404", () => `${base}/missing`],
    ["serves other bytes", () => `${base}/other-bytes`],
    ["cuts the stream off", () => `${base}/cut-off`],
    ["cannot be reached", unreachable],
  ])(
    "takes the file from the next host when the mirror %s",
    async (_, mirror) => {
      const file = path.join(dir, "download");
      await downloadPinned({
        file,
        sha256: SHA256,
        urls: [await mirror(), `${base}/pinned`],
      });
      expect((await fs.readFile(file)).equals(PINNED)).toBe(true);
    },
  );

  it("keeps on with a slow host and leaves one that goes quiet", async () => {
    const file = path.join(dir, "slow");
    requested.length = 0;
    await downloadPinned({
      file,
      sha256: SHA256,
      stallMs: 700,
      urls: [`${base}/stalls`, `${base}/slow`, `${base}/pinned`],
    });
    expect((await fs.readFile(file)).equals(PINNED)).toBe(true);
    expect(requested).toEqual(["/stalls", "/slow"]);
  });

  it("asks nothing of the next host when the mirror serves the file", async () => {
    requested.length = 0;
    await downloadPinned({
      file: path.join(dir, "from-mirror"),
      sha256: SHA256,
      urls: [`${base}/pinned`, `${base}/origin`],
    });
    expect(requested).toEqual(["/pinned"]);
  });

  describe("with `resumes`", () => {
    const download = async (had: Buffer, ...urls: string[]) => {
      const file = path.join(dir, "resumed");
      await fs.writeFile(file, had);
      starts.length = 0;
      await downloadPinned({
        file,
        resumes: true,
        sha256: SHA256,
        stallMs: 300,
        urls: urls.map((url) => `${base}${url}`),
      });
      expect((await fs.readFile(file)).equals(PINNED)).toBe(true);
      return [...starts];
    };
    const half = PINNED.subarray(0, 20_000);

    it("goes on from what a host that went quiet sent", async () => {
      expect(await download(Buffer.alloc(0), "/stalls", "/ranged")).toEqual([
        0, 1000,
      ]);
    });

    it("asks no one for a file that is already whole", async () => {
      expect(await download(PINNED, "/ranged")).toEqual([]);
    });

    it("starts over where the host sends the whole file", async () => {
      expect(await download(half, "/pinned")).toEqual([20_000]);
    });

    it.each([
      ["is not the pinned file's", Buffer.alloc(20_000)],
      ["is longer than the pinned file", Buffer.alloc(PINNED.length + 1)],
    ])(
      "has the last host send the whole file where what was there %s",
      async (_, had) => {
        expect(await download(had, "/missing", "/ranged")).toEqual([
          had.length,
          had.length,
          0,
        ]);
      },
    );
  });

  it("names each host's failure when none serves the pinned bytes", async () => {
    await expect(
      downloadPinned({
        file: path.join(dir, "refused"),
        sha256: SHA256,
        urls: [`${base}/missing`, `${base}/other-bytes`],
      }),
    ).rejects.toThrow(
      /^the download failed \(127\.0\.0\.1:\d+: HTTP 404; 127\.0\.0\.1:\d+: the download's SHA-256 is [0-9a-f]{64}, not the pinned [0-9a-f]{64}\)$/,
    );
  });
});
