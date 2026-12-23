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

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "pinned-download-"));
    server = createServer((request, response) => {
      requested.push(request.url ?? "");
      switch (request.url) {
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
