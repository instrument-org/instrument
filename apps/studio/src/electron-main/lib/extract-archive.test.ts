import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { extractArchive, startExtraction } from "./extract-archive";
import { readZipDirectory, topOfMembers } from "./zip-directory";

const run = promisify(execFile);

// The bridge stands aside, so the rename is the one every system gets.
vi.mock("./mac-native", () => ({
  renameExclusive: () => Promise.resolve(false),
}));

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

/** `data` locked with the zip format's own (PKWARE) encryption under `password`. */
function zipCrypto(password: string, data: Buffer, crc: number) {
  const step = (c: number, byte: number) =>
    ((CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)) >>> 0;
  let [k0, k1, k2] = [0x12_34_56_78, 0x23_45_67_89, 0x34_56_78_90];
  const update = (byte: number) => {
    k0 = step(k0, byte);
    k1 = (Math.imul((k1 + (k0 & 0xff)) >>> 0, 134_775_813) + 1) >>> 0;
    k2 = step(k2, k1 >>> 24);
  };
  for (const byte of Buffer.from(password)) {
    update(byte);
  }
  // Eleven bytes of anything, then the check byte, the top of the CRC.
  const plain = Buffer.concat([
    Buffer.alloc(11, 7),
    Buffer.of(crc >>> 24),
    data,
  ]);
  return Buffer.from(
    plain.map((byte) => {
      const t = (k2 | 2) & 0xff_ff;
      const sealed = byte ^ ((Math.imul(t, t ^ 1) >>> 8) & 0xff);
      update(byte);
      return sealed;
    }),
  );
}

/**
 * A zip of stored (uncompressed) members, as small as the format allows: a
 * name ending in `/` is a folder. `encrypted` sets the flag a password-locked
 * member carries, without encrypting anything; `password` locks each member
 * with it.
 */
function zipOf(
  members: Record<string, string>,
  {
    encrypted = false,
    password,
  }: { encrypted?: boolean; password?: string } = {},
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(members)) {
    const nameBytes = Buffer.from(name, "utf8");
    const plain = Buffer.from(text, "utf8");
    const data =
      password === undefined ? plain : zipCrypto(password, plain, crc32(plain));
    const flags = 0x08_00 | (encrypted || password !== undefined ? 0x1 : 0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt32LE(crc32(plain), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(plain.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt32LE(crc32(plain), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(plain.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(name.endsWith("/") ? 0x10 : 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  const count = Object.keys(members).length;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "extract-archive-"));
});
afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

async function writeZip(
  name: string,
  members: Record<string, string>,
  options?: Parameters<typeof zipOf>[1],
) {
  const at = path.join(dir, name);
  await fs.writeFile(at, zipOf(members, options));
  return at;
}

describe("readZipDirectory", () => {
  it("lists every member and says whether any is encrypted", async () => {
    const plain = path.join(dir, "plain.zip");
    await fs.writeFile(plain, zipOf({ "a/": "", "a/b.txt": "b" }));
    const locked = path.join(dir, "locked.zip");
    await fs.writeFile(locked, zipOf({ "c.txt": "c" }, { encrypted: true }));
    expect(await readZipDirectory(plain)).toEqual({
      encrypted: false,
      names: ["a/", "a/b.txt"],
    });
    expect((await readZipDirectory(locked)).encrypted).toBe(true);
  });

  it("refuses a file that is no zip", async () => {
    const notZip = path.join(dir, "not.zip");
    await fs.writeFile(notZip, "hello");
    await expect(readZipDirectory(notZip)).rejects.toThrow("Not a zip");
  });
});

describe("topOfMembers", () => {
  it.each([
    [
      ["top/", "top/a.txt", "__MACOSX/top/._a.txt"],
      { folder: true, name: "top" },
    ],
    [["a.txt"], { folder: false, name: "a.txt" }],
    [[".DS_Store", "top/", "top/a.txt"], { folder: true, name: "top" }],
    [["a.txt", "b.txt"], null],
  ])("%j unpacks to %j", (names, expected) => {
    expect(topOfMembers(names)).toEqual(expected);
  });
});

describe("extractArchive", () => {
  const extract = (archive: string, signal = new AbortController().signal) =>
    extractArchive({ archive, signal });
  /** What is beside the archive afterward, hidden folders included. */
  const beside = async () => (await fs.readdir(dir)).sort();

  it("brings one folder out as itself, leaving nothing half-made", async () => {
    const archive = await writeZip("download.zip", {
      "project/": "",
      "project/readme.txt": "hello",
    });
    const made = await extract(archive);
    expect(made).toBe(path.join(dir, "project"));
    expect(await fs.readFile(path.join(made, "readme.txt"), "utf8")).toBe(
      "hello",
    );
    expect(await beside()).toEqual(["download.zip", "project"]);
  });

  it("puts several items in a folder named after the archive", async () => {
    const archive = await writeZip("Photos.zip", {
      "a.txt": "a",
      "b.txt": "b",
    });
    const made = await extract(archive);
    expect(made).toBe(path.join(dir, "Photos"));
    expect((await fs.readdir(made)).sort()).toEqual(["a.txt", "b.txt"]);
  });

  it("counts on a name that is taken, a file's before its extension", async () => {
    const archive = await writeZip("one.zip", { "notes.txt": "new" });
    await fs.writeFile(path.join(dir, "notes.txt"), "old");
    const made = await extract(archive);
    expect(made).toBe(path.join(dir, "notes 2.txt"));
    expect(await fs.readFile(path.join(dir, "notes.txt"), "utf8")).toBe("old");
    expect(await fs.readFile(made, "utf8")).toBe("new");
  });

  it("leaves out a Mac's __MACOSX forks and .DS_Store files", async () => {
    const archive = await writeZip("mac.zip", {
      ".DS_Store": "x",
      "__MACOSX/project/._readme.txt": "fork",
      "project/": "",
      "project/.DS_Store": "x",
      "project/readme.txt": "hello",
    });
    const made = await extract(archive);
    expect(made).toBe(path.join(dir, "project"));
    expect(await fs.readdir(made)).toEqual(["readme.txt"]);
  });

  it("keeps both of two members whose names differ only by case", async () => {
    const archive = await writeZip("case.zip", {
      "notes/A.txt": "upper",
      "notes/a.txt": "lower",
    });
    const made = await extract(archive);
    const texts = await Promise.all(
      (await fs.readdir(made)).map((name) =>
        fs.readFile(path.join(made, name), "utf8"),
      ),
    );
    expect(texts.sort()).toEqual(["lower", "upper"]);
  });

  it("fails a password-protected zip at once, as encrypted", async () => {
    const archive = await writeZip(
      "locked.zip",
      { "secret.txt": "hidden" },
      { password: "hunter2" },
    );
    await expect(extract(archive)).rejects.toMatchObject({
      code: "ENCRYPTED",
    });
    expect(await beside()).toEqual(["locked.zip"]);
  }, 5000);

  it.skipIf(process.platform !== "darwin")(
    "marks what it made as quarantined when the zip was",
    async () => {
      const archive = await writeZip("download.zip", {
        "project/": "",
        "project/readme.txt": "hello",
      });
      const mark = "0081;6789abcd;Safari;";
      await run("/usr/bin/xattr", [
        "-w",
        "com.apple.quarantine",
        mark,
        archive,
      ]);
      const made = await extract(archive);
      const { stdout } = await run("/usr/bin/xattr", [
        "-p",
        "com.apple.quarantine",
        path.join(made, "readme.txt"),
      ]);
      expect(stdout.trim()).toBe(mark);
    },
  );

  it("joins a second ask for the same archive to the first", async () => {
    const archive = await writeZip("Photos.zip", {
      "a.txt": "a",
      "b.txt": "b",
    });
    const [first, second] = await Promise.all([
      startExtraction(archive),
      startExtraction(archive),
    ]);
    expect(second.done).toBe(first.done);
    await first.done;
    expect(await beside()).toEqual(["Photos", "Photos.zip"]);
  });

  it("deletes the unfinished folder when canceled", async () => {
    const members: Record<string, string> = {};
    for (let index = 0; index < 400; index += 1) {
      members[`many/file-${index}.txt`] = "x".repeat(2000);
    }
    const archive = await writeZip("many.zip", members);
    const controller = new AbortController();
    await expect(
      extractArchive({
        archive,
        onPercent: () => {
          controller.abort();
        },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "CANCELED" });
    expect(await beside()).toEqual(["many.zip"]);
  });
});
