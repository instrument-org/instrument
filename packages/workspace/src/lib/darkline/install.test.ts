import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { darklineWrapper, fileFromTarGz, installArtifact } from "./install";

/** A ustar entry: its header (name, size in octal, type) and its blocks. */
function tarEntry(name: string, body: Buffer, type = "0"): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124, 12);
  header.write(type, 156, 1);
  header.write("ustar\0", 257, 6);
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return Buffer.concat([header, padded]);
}

function tarGz(...entries: Buffer[]): Buffer {
  return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

describe("fileFromTarGz", () => {
  it("finds the named file past others, at any depth, and skips a folder of that name", () => {
    const archive = tarGz(
      tarEntry("README", Buffer.from("x".repeat(700))),
      tarEntry("pkg/darkline", Buffer.alloc(0), "5"),
      tarEntry("pkg/bin/darkline", Buffer.from("the program")),
    );
    expect(fileFromTarGz(archive, "darkline")?.toString()).toBe("the program");
  });

  it("gives nothing when the archive has no such file", () => {
    expect(
      fileFromTarGz(tarGz(tarEntry("other", Buffer.from("x"))), "darkline"),
    ).toBeUndefined();
  });
});

describe("installArtifact", () => {
  const archive = tarGz(tarEntry("darkline", Buffer.from("#!/bin/sh\n")));
  let server: Server;
  let url = "";
  let dir = "";

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "darkline-install-"));
    server = createServer((request, response) => {
      if (request.url === "/a.tar.gz") {
        response.end(archive);
      } else {
        response.statusCode = 404;
        response.end();
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/a.tar.gz`;
  });

  afterAll(async () => {
    server.close();
    await fs.rm(dir, { force: true, recursive: true });
  });

  const artifact = (sha256: string) => ({
    bytes: archive.length,
    file: "a.tar.gz",
    packed: true,
    sha256,
  });

  it("refuses a download that is not the pinned artifact, leaving nothing", async () => {
    const program = path.join(dir, "refused", "darkline");
    await expect(
      installArtifact({
        artifact: artifact("0".repeat(64)),
        program,
        progress: () => undefined,
        urls: [`${url}-missing`, url],
      }),
    ).rejects.toThrow(/not the pinned/);
    expect(existsSync(path.dirname(program))).toBe(false);
  });

  it("puts the archive's program in place, runnable, with nothing beside it, from the publisher when the mirror lacks it", async () => {
    const program = path.join(dir, "1.0.0", "darkline");
    const lines: string[] = [];
    await installArtifact({
      artifact: artifact(createHash("sha256").update(archive).digest("hex")),
      program,
      progress: (line) => lines.push(line),
      urls: [`${url}-missing`, url],
    });
    expect(await fs.readFile(program, "utf8")).toBe("#!/bin/sh\n");
    expect(await fs.readdir(path.dirname(program))).toEqual(["darkline"]);
    if (process.platform !== "win32") {
      expect((await fs.stat(program)).mode & 0o111).not.toBe(0);
    }
    expect(lines.at(-1)).toMatch(/^Installed Darkline/);
  });
});

describe.skipIf(process.platform === "win32")("darklineWrapper", () => {
  it("runs the program at a path with spaces and quotes, passing every argument as given", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "darkline wrap '"));
    try {
      const program = path.join(dir, "it's darkline");
      await fs.writeFile(program, '#!/bin/sh\nprintf "%s|" "$@"\n', {
        mode: 0o755,
      });
      const wrapper = path.join(dir, "darkline");
      await fs.writeFile(wrapper, darklineWrapper(program).content, {
        mode: 0o755,
      });
      expect(
        execFileSync(wrapper, ["text", "a file.pdf", "--pages", "1-2"], {
          encoding: "utf8",
        }),
      ).toBe("text|a file.pdf|--pages|1-2|");
    } finally {
      await fs.rm(dir, { force: true, recursive: true });
    }
  });
});
