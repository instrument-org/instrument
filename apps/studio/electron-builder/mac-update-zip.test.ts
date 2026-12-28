import { createPackageWithOptions } from "@electron/asar";
import {
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";
import { type ArtifactCreated, Platform } from "electron-builder";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { rewriteMacUpdateZip } from "./mac-update-zip";

const ASAR = "Instrument.app/Contents/Resources/app.asar";
const LINK = "Instrument.app/Contents/Frameworks/Current";
const LINK_MODE = 0o12_0755;

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-update-zip-"));
});
afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

/** The same `length` characters every run, which compress as code does and not away to nothing. */
function code(length: number): string {
  let seed = 1;
  let text = "";
  while (text.length < length) {
    seed = (seed * 48_271) % 2_147_483_647;
    text += `const ${seed.toString(36)} = ${seed % 1000};\n`;
  }
  return text.slice(0, length);
}

async function packAsar(name: string, startup: string): Promise<Uint8Array> {
  const source = path.join(dir, name);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "a-startup.js"), startup);
  await fs.writeFile(path.join(source, "empty.js"), "");
  await fs.writeFile(path.join(source, "native.node"), "unpacked");
  await fs.writeFile(path.join(source, "vendor.js"), code(1_000_000));
  const asar = path.join(dir, `${name}.asar`);
  await createPackageWithOptions(source, asar, { unpack: "*.node" });
  return fs.readFile(asar);
}

/** A zip laid out as electron-builder's, with members on both sides of the asar. */
async function writeZip(name: string, asar: Uint8Array): Promise<string> {
  const zip = new ZipWriter(new Uint8ArrayWriter(), {
    dataDescriptor: false,
    useWebWorkers: false,
    zip64: false,
  });
  const add = (member: string, data: Uint8Array, unixMode: number) =>
    zip.add(member, new Uint8ArrayReader(data), { unixMode });
  await add(LINK, Buffer.from("Versions/A"), LINK_MODE);
  await add(ASAR, asar, 0o10_0644);
  await add("Instrument.app/icon.icns", Buffer.from(code(50_000)), 0o10_0755);
  const file = path.join(dir, `${name}.zip`);
  await fs.writeFile(file, await zip.close());
  return file;
}

async function rewrite(file: string) {
  const event = {
    file,
    packager: { platform: Platform.MAC },
    updateInfo: { sha512: "before", size: 0 },
  };
  // The rest of the event is electron-builder's own, which the hook leaves alone.
  await rewriteMacUpdateZip(event as unknown as ArtifactCreated);
  return event.updateInfo;
}

async function members(file: string) {
  const reader = new ZipReader(new Uint8ArrayReader(await fs.readFile(file)), {
    checkSignature: true,
    useWebWorkers: false,
  });
  const entries = await reader.getEntries();
  return Promise.all(
    entries.map(async (entry) => ({
      data: entry.directory
        ? undefined
        : Buffer.from(await entry.getData(new Uint8ArrayWriter())).toString(
            "base64",
          ),
      mode: entry.unixMode,
      modified: entry.lastModDate,
      name: entry.filename,
    })),
  );
}

/** Each block of the file's blockmap: its checksum and size. */
async function blocks(file: string): Promise<[string, number][]> {
  const { files } = JSON.parse(
    gunzipSync(await fs.readFile(`${file}.blockmap`)).toString(),
  ) as { files: { checksums: string[]; sizes: number[] }[] };
  return files.flatMap(({ checksums, sizes }) =>
    checksums.map((checksum, at): [string, number] => [
      checksum,
      sizes[at] ?? 0,
    ]),
  );
}

describe("rewriteMacUpdateZip", () => {
  it("leaves a file that didn't change out of the next update's download", async () => {
    const first = await writeZip("1", await packAsar("v1", code(2000)));
    const second = await writeZip("2", await packAsar("v2", code(2100)));
    await rewrite(first);
    const { size } = await rewrite(second);

    const had = new Set((await blocks(first)).map(([checksum]) => checksum));
    const downloaded = (await blocks(second))
      .filter(([checksum]) => !had.has(checksum))
      .reduce((total, [, bytes]) => total + bytes, 0);
    // The changed file and the asar's header, and the edges of what follows.
    expect(downloaded).toBeGreaterThan(0);
    expect(downloaded / size).toBeLessThan(0.35);
  });

  it("unpacks to what electron-builder zipped, and tells the feed its hash and size", async () => {
    const file = await writeZip("1", await packAsar("v1", code(2000)));
    const before = await members(file);
    const original = await fs.readFile(file);

    const updateInfo = await rewrite(file);

    const rewritten = await fs.readFile(file);
    expect(rewritten.equals(original)).toBe(false);
    expect(await members(file)).toEqual(before);
    expect(before.find(({ name }) => name === LINK)?.mode).toBe(LINK_MODE);
    expect(updateInfo).toEqual({
      sha512: createHash("sha512").update(rewritten).digest("base64"),
      size: rewritten.length,
    });
  });

  it("fails on an asar it can't read, leaving the zip as it was and nothing beside it", async () => {
    const asar = await packAsar("v1", code(2000));
    const file = await writeZip("1", asar.subarray(0, 40));
    const original = await fs.readFile(file);
    const folder = await fs.readdir(dir);

    await expect(rewrite(file)).rejects.toThrow("Couldn't rewrite");

    expect((await fs.readFile(file)).equals(original)).toBe(true);
    expect(await fs.readdir(dir)).toEqual(folder);
  });
});
