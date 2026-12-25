import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import {
  blobName,
  blobPath,
  BlobNotAtHand,
  isBlobName,
  readBlobPromptly,
  writeBlob,
} from "./blobs";

const dir = withTempDir("records-blobs");

const PNG_BYTES = Buffer.from("not really a png");

async function save(bytes: Uint8Array, mediaType: string): Promise<string> {
  const name = blobName(bytes, mediaType);
  await writeBlob(dir.path, name, bytes);
  return name;
}

describe("writeBlob", () => {
  it("names the bytes by their hash and media type, with nothing left behind", async () => {
    const name = await save(PNG_BYTES, "image/png");

    expect(isBlobName(name)).toBe(true);
    expect(name).toBe(
      `sha256-${createHash("sha256").update(PNG_BYTES).digest("hex")}.png`,
    );
    await expect(fs.readFile(blobPath(dir.path, name))).resolves.toEqual(
      PNG_BYTES,
    );
    await expect(fs.readdir(path.join(dir.path, "blobs"))).resolves.toEqual([
      name,
    ]);
  });

  it("gives the same bytes the same name", async () => {
    const first = await save(PNG_BYTES, "image/png");
    const second = await save(Buffer.from(PNG_BYTES), "image/png");

    expect(second).toBe(first);
  });

  it("leaves a blob that is already there alone", async () => {
    const name = await save(PNG_BYTES, "image/png");
    // Whatever is under the name stays: a blob is never written over.
    await fs.writeFile(blobPath(dir.path, name), "already here");

    await save(PNG_BYTES, "image/png");

    await expect(fs.readFile(blobPath(dir.path, name), "utf8")).resolves.toBe(
      "already here",
    );
  });

  it("writes one file when many ask for the same bytes at once", async () => {
    const names = await Promise.all(
      Array.from({ length: 20 }, () => save(PNG_BYTES, "image/png")),
    );

    expect(new Set(names).size).toBe(1);
    await expect(fs.readdir(path.join(dir.path, "blobs"))).resolves.toEqual([
      names[0],
    ]);
  });

  it("names bytes of a media type it does not know .bin", () => {
    expect(blobName(PNG_BYTES, "application/x-unheard-of")).toMatch(/\.bin$/);
  });
});

describe("readBlobPromptly", () => {
  // A file with contents and no blocks on disk is how macOS shows one kept in
  // the cloud; a sparse file looks the same to `stat`.
  it.runIf(process.platform === "darwin")(
    "refuses a blob kept in the cloud without reading it",
    async () => {
      const name = await save(PNG_BYTES, "image/png");
      const file = blobPath(dir.path, name);
      await fs.rm(file);
      await fs.writeFile(file, "");
      await fs.truncate(file, 1 << 20);

      await expect(readBlobPromptly(dir.path, name, 60_000)).rejects.toThrow(
        BlobNotAtHand,
      );
    },
  );
});
