import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { type CloudService } from "../schemas/cloud-service";
import { icloudPlaceholder } from "../test/helpers/icloud-placeholder";
import { withTempDir } from "../test/helpers/temp-dir";
import {
  CachedReads,
  type CloudFileChecks,
  filePresence,
  filePresenceSync,
  FileNotAtHand,
  installFileChecks,
  isWorkspaceThere,
  isWorkspaceThereSync,
  keptByNameOnly,
  placeholderOf,
  placeholderFileSize,
  readBytes,
  readHead,
  readLinesFrom,
  readPromptly,
  readText,
} from "./workspace-files";

const dir = withTempDir("workspace-files");

afterEach(() => {
  vi.restoreAllMocks();
});

async function write(name: string, text: string): Promise<string> {
  const file = path.join(dir.path, name);
  await fs.writeFile(file, text);
  return file;
}

/** Every file stats as one with contents and no blocks on disk: kept in the cloud only. */
function evictEverything() {
  const stat = fsSync.promises.stat;
  vi.spyOn(fsSync.promises, "stat").mockImplementation(async (file) =>
    Object.assign(await stat(file), { blocks: 0 }),
  );
  return vi.spyOn(fsSync.promises, "open");
}

describe("keptByNameOnly", () => {
  it.each([
    ["darwin", 12, 0, true],
    ["darwin", 12, 8, false],
    ["darwin", 0, 0, false],
    ["linux", 12, 0, false],
  ] as const)(
    "on %s, size %d and %d blocks: %s",
    (platform, size, blocks, kept) => {
      const stats = Object.assign(fsSync.statSync(dir.path), { blocks, size });
      vi.spyOn(stats, "isFile").mockReturnValue(true);
      expect(keptByNameOnly(stats, platform)).toBe(kept);
    },
  );

  it("never says a folder is kept by name only", () => {
    const stats = Object.assign(fsSync.statSync(dir.path), {
      blocks: 0,
      size: 64,
    });
    expect(keptByNameOnly(stats, "darwin")).toBe(false);
  });
});

describe("placeholderFileSize", () => {
  it("reads the size of the file a placeholder stands for", () => {
    // `plutil -convert binary1` of a placeholder's keys, as macOS writes them.
    const fromPlutil = Buffer.from(
      "YnBsaXN0MDDTAQIDBAUGXxAQTlNVUkxGaWxlU2l6ZUtleVxOU1VSTE5hbWVLZXlfEBhOU1VSTEZpbGVSZXNvdXJjZVR5cGVLZXkSB1vNFV8QL3NldHRpbmdzLjAxMjM0NTY3ODlhYmNkZWYwMTIzNDU2Nzg5YWJjZGVmLmpzb25sXxAcTlNVUkxGaWxlUmVzb3VyY2VUeXBlUmVndWxhcggPIi9KT4EAAAAAAAABAQAAAAAAAAAHAAAAAAAAAAAAAAAAAAAAoA==",
      "base64",
    );

    expect(placeholderFileSize(fromPlutil)).toBe(123_456_789);
    expect(placeholderFileSize(icloudPlaceholder("a.jsonl", 42))).toBe(42);
    expect(placeholderFileSize(Buffer.from("a line\n"))).toBeUndefined();
    expect(placeholderFileSize(fromPlutil.subarray(0, 40))).toBeUndefined();
  });
});

describe("reads", () => {
  it("reads a whole file, its head, and its whole lines from an offset", async () => {
    const file = await write("log.jsonl", "one\ntwo\nthree\nhalf");
    expect({
      bytes: (await readBytes(file)).toString("utf8"),
      head: await readHead(file, 6),
      lines: await readLinesFrom(file, 4),
      text: await readText(file),
    }).toMatchInlineSnapshot(`
      {
        "bytes": "one
      two
      three
      half",
        "head": "one
      tw",
        "lines": {
          "end": 14,
          "lines": [
            "two",
            "three",
          ],
        },
        "text": "one
      two
      three
      half",
      }
    `);
  });

  it("fails for a file that is not there", async () => {
    await expect(
      readText(path.join(dir.path, "missing.md")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.runIf(process.platform === "darwin")(
    "waits for a file kept in the cloud only",
    async () => {
      const file = await write("APP.md", "contents\n");
      evictEverything();
      expect(await readText(file)).toBe("contents\n");
    },
  );
});

describe("CachedReads", () => {
  it("reads a file again only once its size or modification time changes", async () => {
    const file = await write("APP.md", "first");
    const parse = vi.fn((text: string) => text.toUpperCase());
    const reads = new CachedReads(parse);
    expect(await reads.read(file)).toBe("FIRST");
    expect(await reads.read(file)).toBe("FIRST");
    expect(parse).toHaveBeenCalledTimes(1);
    await fs.writeFile(file, "second");
    expect(await reads.read(file)).toBe("SECOND");
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it("keeps only the files a prune names", async () => {
    const kept = await write("kept.md", "kept");
    const gone = await write("gone.md", "gone");
    const parse = vi.fn((text: string) => text);
    const reads = new CachedReads(parse);
    await reads.read(kept);
    await reads.read(gone);

    reads.prune([kept]);
    await reads.read(kept);
    await reads.read(gone);

    expect(parse.mock.calls.map(([text]) => text)).toEqual([
      "kept",
      "gone",
      "gone",
    ]);
  });
});

describe("reads at once", () => {
  it("keeps at most eight open however many callers fan out", async () => {
    const files = await Promise.all(
      Array.from({ length: 30 }, (_, i) => write(`f${i}.md`, `file ${i}`)),
    );
    const open = fsSync.promises.open;
    let inFlight = 0;
    let most = 0;
    vi.spyOn(fsSync.promises, "open").mockImplementation(async (...args) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      // Long enough that every caller has asked before the first one finishes.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const handle = await open(...args);
      const close = handle.close.bind(handle);
      handle.close = async () => {
        inFlight -= 1;
        await close();
      };
      return handle;
    });

    const texts = await Promise.all(files.map((file) => readText(file)));

    expect(most).toBe(8);
    expect(texts[29]).toBe("file 29");
  });

  it("lets the next read in when one fails", async () => {
    const missing = path.join(dir.path, "missing.md");
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => readText(missing)),
    );
    const file = await write("after.md", "after");

    expect(results.every((result) => result.status === "rejected")).toBe(true);
    await expect(readText(file)).resolves.toBe("after");
  });
});

/** Checks where everything is in a folder `service` syncs, and `dataless` files are kept by name only. */
function checksOf(
  service: CloudService | undefined,
  dataless: string[] = [],
): CloudFileChecks {
  return {
    cloudServiceOf: () => service,
    isDataless: (file) => dataless.includes(file),
  };
}

describe("filePresence", () => {
  it.each([
    ["a file with its contents", "here", "here", "here"],
    ["a file kept by name only", "in-cloud", "in-cloud", "in-cloud"],
    ["nothing at the path", "not-arrived", "gone", "not-arrived"],
    ["a placeholder before macOS 14", "in-cloud", "in-cloud", "in-cloud"],
  ] as const)(
    "tells %s: %s in iCloud Drive, %s outside, %s in another service",
    async (what, inICloud, outside, inDropbox) => {
      const file = path.join(dir.path, "notes.md");
      const dataless: string[] = [];
      if (what === "a file with its contents") {
        await fs.writeFile(file, "words");
      } else if (what === "a file kept by name only") {
        await fs.writeFile(file, "words");
        dataless.push(file);
      } else if (what === "a placeholder before macOS 14") {
        await fs.writeFile(
          placeholderOf(file),
          icloudPlaceholder("notes.md", 5),
        );
      }
      for (const [service, kind] of [
        ["icloud-drive", inICloud],
        [undefined, outside],
        ["dropbox", inDropbox],
      ] as const) {
        const checks = checksOf(service, dataless);
        expect((await filePresence(file, checks)).kind).toBe(kind);
        expect(filePresenceSync(file, checks).kind).toBe(kind);
      }
    },
  );

  it("throws a failure to look that says nothing of where the file is", async () => {
    const file = await write("locked.md", "words");
    vi.spyOn(fsSync.promises, "stat").mockRejectedValue(
      Object.assign(new Error("denied"), { code: "EACCES" }),
    );
    await expect(filePresence(file, checksOf("icloud-drive"))).rejects.toThrow(
      "denied",
    );
  });
});

describe("isWorkspaceThere", () => {
  it.each([
    ["on this computer", "workspace.json", true],
    ["in iCloud by name only", ".workspace.json.icloud", true],
    ["nowhere", undefined, false],
  ] as const)("with workspace.json %s: %s", async (_where, name, there) => {
    // What the app makes again at the path of a workspace that is away.
    await fs.mkdir(path.join(dir.path, ".instrument", "devices"), {
      recursive: true,
    });
    if (name) {
      await write(path.join(".instrument", name), "{}");
    }
    expect(await isWorkspaceThere(dir.path)).toBe(there);
    expect(isWorkspaceThereSync(dir.path)).toBe(there);
  });
});

describe("readPromptly", () => {
  it("refuses a file kept by name only without reading it", async () => {
    const file = await write("kept.md", "words");
    const open = vi.spyOn(fsSync.promises, "open");
    const read = readPromptly(file, 1000, checksOf("dropbox", [file]));
    await expect(read).rejects.toBeInstanceOf(FileNotAtHand);
    await expect(read).rejects.toMatchObject({ reason: "in-cloud" });
    expect(open).not.toHaveBeenCalled();
  });

  it("asks for another file's download at a path it asked for a moment ago", async () => {
    const requestDownload = vi.fn(() => Promise.resolve());
    onTestFinished(installFileChecks({ requestDownload }));
    const file = await write("DRAFT.md", "first");
    const look = () =>
      readPromptly(file, 1000, checksOf("icloud-drive", [file])).catch(
        () => undefined,
      );
    await look();
    await look();
    expect(requestDownload).toHaveBeenCalledTimes(1);

    await fs.rename(await write("next.md", "second"), file);
    await look();
    expect(requestDownload).toHaveBeenCalledTimes(2);
  });

  it("reads a file that is here, and fails as a read would on one that isn't", async () => {
    const file = await write("here.md", "words");
    expect(
      (await readPromptly(file, 1000, checksOf("icloud-drive"))).toString(),
    ).toBe("words");
    await expect(
      readPromptly(path.join(dir.path, "none.md"), 1000, checksOf(undefined)),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("counts a read's time from its own turn, and gives one outside a synced folder longer", async () => {
    const file = await write("mine.md", "words");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const reads: (() => void)[] = [];
      // `as`: a handle with only what the read uses.
      vi.spyOn(fsSync.promises, "open").mockImplementation(() =>
        Promise.resolve({
          close: () => Promise.resolve(),
          readFile: () =>
            new Promise<Buffer>((resolve) => {
              reads.push(() => resolve(Buffer.from("words")));
            }),
        } as unknown as fs.FileHandle),
      );
      const started = (count: number) =>
        vi.waitFor(() => {
          expect(reads).toHaveLength(count);
        });
      // Every turn taken and a ninth waiting, so the tenth waits for two.
      const ahead = Array.from({ length: 9 }, (_, n) =>
        readText(path.join(dir.path, `ahead-${n}.md`)),
      );
      await started(8);
      const synced = readPromptly(file, 500, checksOf("icloud-drive"));
      const settled = vi.fn();
      void synced.then(settled, settled);
      // Past the look at where the file is, which is real disk work.
      await new Promise((resolve) => setImmediate(resolve));
      await fs.stat(file);
      await vi.advanceTimersByTimeAsync(300);
      reads[0]?.();
      await started(9);
      await vi.advanceTimersByTimeAsync(300);
      reads[1]?.();
      await started(10);
      await vi.advanceTimersByTimeAsync(400);
      expect(settled).not.toHaveBeenCalled();
      reads[9]?.();
      expect((await synced).toString()).toBe("words");

      const own = readPromptly(file, 500, checksOf(undefined));
      await started(11);
      await vi.advanceTimersByTimeAsync(5000);
      reads[10]?.();
      expect((await own).toString()).toBe("words");

      // Syncthing has every file whole, so a slow read is a slow disk there too.
      const inSyncthing = readPromptly(file, 500, checksOf("syncthing"));
      await started(12);
      await vi.advanceTimersByTimeAsync(5000);
      reads[11]?.();
      expect((await inSyncthing).toString()).toBe("words");

      for (const finish of reads) {
        finish();
      }
      await Promise.all(ahead);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a read that outlasts its time, and the file at once until it ends", async () => {
    const file = await write("slow.md", "words");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let finish = () => {};
      const hanging = new Promise<Buffer>((resolve) => {
        finish = () => resolve(Buffer.from("words"));
      });
      const readFile = vi.fn(() => hanging);
      // `as`: a handle with only what the read uses.
      vi.spyOn(fsSync.promises, "open").mockResolvedValue({
        close: () => Promise.resolve(),
        readFile,
      } as unknown as fs.FileHandle);
      const read = readPromptly(file, 500, checksOf("icloud-drive"));
      const settled = read.catch((error: unknown) => error);
      // Past the look at where the file is, which is real disk work.
      await vi.waitFor(() => {
        expect(readFile).toHaveBeenCalled();
      });
      await vi.advanceTimersByTimeAsync(500);
      expect(await settled).toMatchObject({ reason: "late" });
      await expect(
        readPromptly(file, 500, checksOf("icloud-drive")),
      ).rejects.toMatchObject({ reason: "late" });
      finish();
    } finally {
      vi.useRealTimers();
    }
  });
});
