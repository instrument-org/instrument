import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { icloudPlaceholder } from "../../test/helpers/icloud-placeholder";
import { stuckFile } from "../../test/helpers/stuck-file";
import { withTempDir } from "../../test/helpers/temp-dir";
import { LEAST_CLONED_BYTES } from "../clone-or-copy-file";
import { type DeviceId } from "../records/device-id";
import { DEVICE_A, DEVICE_B, DEVICE_C } from "../records/test-records";
import { SyncedFold } from "../synced-store/synced-fold";
import {
  isSyncedFileName,
  type SyncedRecord,
  syncedLine,
} from "../synced-store/synced-record";
import {
  openSyncedStore,
  type SyncedStore,
} from "../synced-store/synced-store";
import { placeholderOf } from "../workspace-files";
import { chatKinds } from "./chat-files";
import { ACTIVITY_KIND, DEVICES_KINDS, syncedKind } from "./device-files";
import {
  type CopyWrite,
  RecordsCopy,
  type RecordsCopyOptions,
} from "./records-copy";
import {
  rowsInMemory,
  type SentPosition,
  type TakenInFile,
} from "./sent-positions";

const dir = withTempDir("records-copy");
const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const BOOKMARKS = syncedKind("bookmarks");
const OWN = `${DEVICE_A}/bookmarks.jsonl`;

/** The workspace's devices folder, and the local copy of it. */
const folder = (file = "") => path.join(dir.path, "folder", file);
const local = (file = "") => path.join(dir.path, "local", file);
/** A path in the folder by its name there, as the copy names files: `/` between parts on every platform. */
const nameInFolder = (file: string) =>
  path.relative(folder(), file).split(path.sep).join("/");

const opened: { close(): void }[] = [];
afterEach(() => {
  for (const each of opened.splice(0)) {
    each.close();
  }
});

/**
 * A computer's local copy and the sync service between it and the folder:
 * files the service keeps by name only are in `evicted`, and a download
 * brings one back.
 */
function computer({
  evicted = new Set<string>(),
  positions = new Map<string, SentPosition>(),
  ...options
}: {
  evicted?: Set<string>;
  positions?: Map<string, SentPosition>;
} & Omit<Partial<RecordsCopyOptions>, "positions"> = {}) {
  const downloads: string[] = [];
  const copy = new RecordsCopy({
    device: DEVICE_A,
    download: (file) => {
      downloads.push(nameInFolder(file));
      evicted.delete(file);
      return Promise.resolve();
    },
    folderDir: folder(),
    isKeptByNameOnly: (file) => evicted.has(file),
    kinds: [BOOKMARKS, ACTIVITY_KIND],
    localDir: local(),
    now: () => T0,
    positions: rowsInMemory(positions),
    sendDelayMs: 0,
    ...options,
  });
  opened.push(copy);
  return { copy, downloads, evicted, positions };
}

async function openStore(copy: RecordsCopy): Promise<SyncedStore> {
  const store = await openSyncedStore({
    copy: { kind: BOOKMARKS, records: copy },
    device: DEVICE_A,
    devicesDir: local(),
    domain: "bookmarks",
    now: () => T0,
    watch: false,
  });
  opened.push(store);
  return store;
}

const set = (key: string, title = key) => ({
  key,
  t: "set" as const,
  value: { title },
});

/** A line as a device writes it, without the store. */
function line(
  device: DeviceId,
  seq: number,
  key: string,
  title = key,
  at = T0,
): string {
  const record: SyncedRecord = {
    at: new Date(at),
    device,
    key,
    seq,
    t: "set",
    value: { title },
  };
  return syncedLine(record);
}

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const read = (file: string) => fs.readFileSync(file, "utf8");

/**
 * Rewrites a file at the same size, dated a second after its last change:
 * the copy tells a change by size and time, and Windows dates two writes
 * within a clock tick of each other (about 16 ms) the same.
 */
function rewriteLater(file: string, text: string) {
  const { mtime } = fs.statSync(file);
  write(file, text);
  const later = new Date(mtime.getTime() + 1000);
  fs.utimesSync(file, later, later);
}

/** Evicts a folder file as iCloud Drive did before macOS 14: a placeholder in its place. */
function evictAsPlaceholder(file: string) {
  const { size } = fs.statSync(file);
  fs.rmSync(file);
  fs.writeFileSync(
    placeholderOf(file),
    icloudPlaceholder(path.basename(file), size),
  );
}

/** The bookmarks every file of the store in a devices folder says, as any device folds them. */
function foldOf(devicesDir: string): Map<string, unknown> {
  const fold = new SyncedFold();
  for (const device of fs.readdirSync(devicesDir)) {
    const deviceDir = path.join(devicesDir, device);
    for (const name of fs.readdirSync(deviceDir)) {
      if (isSyncedFileName(name, "bookmarks")) {
        fold.add(
          path.join(deviceDir, name),
          fs.readFileSync(path.join(deviceDir, name)),
        );
      }
    }
  }
  return fold.entries();
}

const asides = () =>
  fs.readdirSync(folder(DEVICE_A)).filter((name) => name.includes("-aside-"));

/** A file's id, whole: a number rounds an NTFS one, and two files made in a row can round to the same. */
const inoOf = (file: string) => fs.statSync(file, { bigint: true }).ino;

describe("sending", () => {
  it("appends only what follows the position to the folder's copy", async () => {
    const { copy, positions } = computer();
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    expect(read(folder(OWN))).toBe(read(local(OWN)));
    const ino = inoOf(folder(OWN));

    await store.apply([set("b")]);
    await copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    // The same file, appended to.
    expect(inoOf(folder(OWN))).toBe(ino);
    expect(positions.get(OWN)?.size).toBe(fs.statSync(local(OWN)).size);
  });

  it("replaces a copy the service keeps by name only through a rename, downloading nothing", async () => {
    const { copy, downloads, evicted } = computer();
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    const ino = inoOf(folder(OWN));
    evicted.add(folder(OWN));

    await store.apply([set("b")]);
    await copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(inoOf(folder(OWN))).not.toBe(ino);
    expect(downloads).toEqual([]);
  });

  it("says each copy of a file written once, a try that failed included", async () => {
    const writes: CopyWrite[] = [];
    const { copy } = computer({
      kinds: chatKinds(DEVICE_A),
      onWrote: (each) => writes.push(each),
      steadyMs: 0,
    });
    const picture = local(`${DEVICE_A}/blobs/sha256-1.png`);
    write(picture, "picture");
    // Behind the clock, or a try in the same tick leaves it as still changing.
    fs.utimesSync(picture, new Date(T0), new Date(T0));
    const rename = vi
      .spyOn(fs.promises, "rename")
      .mockRejectedValueOnce(new Error("held"));
    await copy.sendChanged();
    expect(fs.existsSync(folder(`${DEVICE_A}/blobs/sha256-1.png`))).toBe(false);
    rename.mockRestore();
    await copy.sendChanged();
    await copy.sendChanged();

    expect(read(folder(`${DEVICE_A}/blobs/sha256-1.png`))).toBe("picture");
    const copied = { bytes: 7, kind: "chat-blobs", why: "copied" };
    expect(writes).toEqual([copied, copied]);
  });

  it.skipIf(process.platform !== "darwin")(
    "clones a large picture either way on macOS, saying it wrote no bytes",
    async () => {
      const writes: CopyWrite[] = [];
      const { copy } = computer({
        kinds: chatKinds(DEVICE_A),
        onWrote: (each) => writes.push(each),
        steadyMs: 0,
      });
      const picture = "x".repeat(LEAST_CLONED_BYTES);
      const mine = `${DEVICE_A}/blobs/sha256-1.png`;
      const theirs = `${DEVICE_B}/blobs/sha256-2.png`;
      write(local(mine), picture);
      fs.utimesSync(local(mine), new Date(T0), new Date(T0));
      write(folder(theirs), picture);

      await copy.sendChanged();
      await copy.takeIn(chatKinds(DEVICE_A));

      expect(read(folder(mine)) === picture).toBe(true);
      expect(read(local(theirs)) === picture).toBe(true);
      const cloned = { bytes: 0, kind: "chat-blobs", why: "copied" };
      expect(writes).toEqual([cloned, cloned]);
    },
  );

  it("writes a copy evicted again within a minute whole only once, holding back the lines until later or a quit", async () => {
    let now = T0;
    const writes: CopyWrite[] = [];
    const { copy, evicted } = computer({
      now: () => now,
      onWrote: (each) => writes.push(each),
    });
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    writes.length = 0;
    const applyEvicted = async (key: string) => {
      evicted.add(folder(OWN));
      await store.apply([set(key)]);
      await copy.sendChanged();
    };

    await applyEvicted("b");
    const sent = read(folder(OWN));
    await applyEvicted("c");
    await applyEvicted("d");
    expect(read(folder(OWN))).toBe(sent);
    expect(copy.waiting.toSend).toBe(1);

    now += 60_000;
    await copy.sendChanged();
    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(copy.waiting.toSend).toBe(0);
    expect(writes.map(({ why }) => why)).toEqual(["evicted", "evicted"]);

    await applyEvicted("e");
    await copy.sendChanged({ atOnce: true });
    expect(read(folder(OWN))).toBe(read(local(OWN)));
  });

  it("waits longer to write a larger evicted copy whole again", async () => {
    let now = T0;
    const file = `${DEVICE_A}/activity/2026-12.jsonl`;
    const { copy, evicted } = computer({ now: () => now });
    write(local(file), `${"x".repeat(3_000_000)}\n`);
    await copy.sendChanged();
    const addEvicted = async () => {
      evicted.add(folder(file));
      fs.appendFileSync(local(file), "y\n");
      await copy.sendChanged();
    };
    await addEvicted();
    const sent = fs.statSync(folder(file)).size;

    now += 2 * 60_000;
    await addEvicted();
    expect(fs.statSync(folder(file)).size).toBe(sent);

    now += 2 * 60_000;
    await copy.sendChanged();
    expect(fs.statSync(folder(file)).size).toBe(fs.statSync(local(file)).size);
  });

  it("sends nothing past a position whose bytes in the folder are not the ones it sent, and keeps the folder's lines", async () => {
    const { copy } = computer();
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    // A backup from another history put back over it, the same length.
    const sent = read(folder(OWN));
    const restored = line(DEVICE_A, 0, "z");
    write(folder(OWN), `${restored.trimEnd().padEnd(sent.length - 1, " ")}\n`);
    expect(read(folder(OWN))).toHaveLength(sent.length);

    await store.apply([set("b")]);
    await copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(asides()).toHaveLength(1);
    expect([...foldOf(folder()).keys()].toSorted()).toEqual(["a", "b", "z"]);
  });

  it("sets the folder's lines aside once while the service refuses the replace that follows", async () => {
    const { copy } = computer();
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    fs.appendFileSync(folder(OWN), line(DEVICE_A, 1, "older", "older", T0 + 5));
    await store.apply([set("b")]);
    // The sync service holds the file: each pass's replace fails.
    const { rename } = fs.promises;
    const refusing = vi
      .spyOn(fs.promises, "rename")
      .mockImplementation((from, to) =>
        to === folder(OWN)
          ? Promise.reject(
              Object.assign(new Error("EPERM: operation not permitted"), {
                code: "EPERM",
              }),
            )
          : rename(from, to),
      );
    await copy.settled();
    await copy.sendChanged();
    await copy.sendChanged();
    refusing.mockRestore();
    await copy.sendChanged();
    await copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(asides()).toHaveLength(1);
    expect(
      fs
        .readdirSync(local(DEVICE_A))
        .filter((name) => name.includes("-aside-")),
    ).toHaveLength(1);
    expect([...foldOf(folder()).keys()].toSorted()).toEqual([
      "a",
      "b",
      "older",
    ]);
  });

  it("keeps what an older build wrote in place in the folder, beside the local copy's own, after a downgrade and an upgrade", async () => {
    const { copy } = computer();
    let store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    // The older build appends to the folder's copy, carrying on its seqs.
    fs.appendFileSync(folder(OWN), line(DEVICE_A, 1, "older", "older", T0 + 5));
    // Upgraded again: the local copy carries on from where it was.
    store.close();
    copy.close();
    const again = computer();
    void again.copy.start();
    store = await openStore(again.copy);
    await store.apply([set("newer")]);
    await again.copy.settled();
    await store.look();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(asides()).toHaveLength(1);
    const keys = ["a", "newer", "older"];
    expect([...foldOf(folder()).keys()].toSorted()).toEqual(keys);
    expect([...foldOf(local()).keys()].toSorted()).toEqual(keys);
    expect([...store.entries().keys()].toSorted()).toEqual(keys);
  });

  it("sends again what a restore of an older backup took from the folder, setting nothing aside", async () => {
    const { copy } = computer();
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    const backup = read(folder(OWN));
    await store.apply([set("b")]);
    await copy.settled();
    write(folder(OWN), backup);

    await store.apply([set("c")]);
    await copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(asides()).toEqual([]);
  });

  it("sends again what a restore took from the folder once a look sees it, with nothing written here", async () => {
    const { copy } = computer();
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    const backup = read(folder(OWN));
    await store.apply([set("b")]);
    await copy.settled();
    write(folder(OWN), backup);

    await store.look();
    await copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
  });

  it("merges the activity lines an older build wrote in place into the local copy", async () => {
    const month = `${DEVICE_A}/activity/2026-12.jsonl`;
    const { copy } = computer();
    write(local(month), '{"id":"mine-1"}\n');
    copy.wrote(month);
    await copy.settled();
    fs.appendFileSync(folder(month), '{"id":"older"}\n');
    fs.appendFileSync(local(month), '{"id":"mine-2"}\n');

    copy.wrote(month);
    await copy.settled();

    expect(read(local(month))).toBe(
      '{"id":"mine-1"}\n{"id":"mine-2"}\n{"id":"older"}\n',
    );
    expect(read(folder(month))).toBe(read(local(month)));
  });

  it("sends what is waiting when a quit flushes", async () => {
    const { copy } = computer({ sendDelayMs: 60_000 });
    const store = await openStore(copy);
    await store.apply([set("a")]);
    copy.wrote(OWN);

    await copy.flush(1000);

    expect(read(folder(OWN))).toBe(read(local(OWN)));
  });

  it("sends what changed ahead of the looks queued before it, as a quit asks", async () => {
    write(folder(`${DEVICE_B}/bookmarks.jsonl`), line(DEVICE_B, 0, "b"));
    write(folder(`${DEVICE_C}/bookmarks.jsonl`), line(DEVICE_C, 0, "c"));
    const { copy } = computer({
      layout: {
        isGroup: (name) =>
          [DEVICE_A, DEVICE_B, DEVICE_C].some((device) => device === name),
        // Each group a look goes through takes its while.
        lookedAt: () => new Promise((resolve) => setTimeout(resolve, 300)),
        writesIn: (group) => group === DEVICE_A,
      },
    });
    void copy.takeIn([BOOKMARKS]);
    void copy.takeIn([BOOKMARKS]);
    write(local(OWN), line(DEVICE_A, 0, "a"));

    const started = performance.now();
    await copy.sendChanged();

    expect(read(folder(OWN))).toBe(line(DEVICE_A, 0, "a"));
    expect(performance.now() - started).toBeLessThan(800);
  });

  it("carries on at the next launch from the positions, the last one having quit without waiting", async () => {
    const positions = new Map<string, SentPosition>();
    const { copy } = computer({ positions });
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    await store.apply([set("b")]);
    // Quit before the send.
    store.close();
    copy.close();
    expect(read(folder(OWN))).not.toBe(read(local(OWN)));

    const next = computer({ positions });
    void next.copy.start();
    await next.copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(asides()).toEqual([]);
  });

  it("sends no line twice when the copier was killed after an append and before keeping its position", async () => {
    const positions = new Map<string, SentPosition>();
    const { copy } = computer({ positions });
    const store = await openStore(copy);
    await store.apply([set("a")]);
    await copy.settled();
    const before = new Map(positions);
    await store.apply([set("b")]);
    await copy.settled();
    store.close();
    copy.close();
    // Killed once the append landed: workspace.db still has the position before it.
    positions.clear();
    for (const [file, position] of before) {
      positions.set(file, position);
    }
    fs.appendFileSync(local(OWN), line(DEVICE_A, 2, "c"));

    const next = computer({ positions });
    void next.copy.start();
    await next.copy.settled();

    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(asides()).toEqual([]);
  });
});

describe("taking in", () => {
  it("takes in another device's files that name its computer, its state and its models, and never one only a phone reads", async () => {
    write(folder(`${DEVICE_B}/device.json`), '{"name":"B"}');
    write(folder(`${DEVICE_B}/status.json`), '{"state":"asleep"}');
    write(folder(`${DEVICE_B}/models.json`), '{"format":1,"models":[]}');
    write(folder(`${DEVICE_B}/chat-list.json`), '{"chats":[]}');
    write(local(`${DEVICE_A}/status.json`), '{"state":"awake"}');
    write(local(`${DEVICE_A}/models.json`), '{"format":1,"models":[]}');
    const { copy } = computer({ kinds: DEVICES_KINDS });

    await copy.start();

    expect(read(local(`${DEVICE_B}/device.json`))).toBe('{"name":"B"}');
    expect(read(local(`${DEVICE_B}/status.json`))).toBe('{"state":"asleep"}');
    expect(read(local(`${DEVICE_B}/models.json`))).toBe(
      '{"format":1,"models":[]}',
    );
    expect(fs.existsSync(local(`${DEVICE_B}/chat-list.json`))).toBe(false);
    expect(read(folder(`${DEVICE_A}/status.json`))).toBe('{"state":"awake"}');
    expect(read(folder(`${DEVICE_A}/models.json`))).toBe(
      '{"format":1,"models":[]}',
    );
  });

  it("sends what was written here with no word of it, at a look or a pass over the local copy", async () => {
    const { copy } = computer();
    write(local(OWN), line(DEVICE_A, 0, "a"));
    copy.wrote(OWN);
    await copy.settled();

    fs.appendFileSync(local(OWN), line(DEVICE_A, 1, "b"));
    await copy.takeIn([BOOKMARKS]);
    await copy.settled();
    expect(read(folder(OWN))).toBe(
      line(DEVICE_A, 0, "a") + line(DEVICE_A, 1, "b"),
    );

    fs.appendFileSync(local(OWN), line(DEVICE_A, 2, "c"));
    await copy.sendChanged();
    expect(read(folder(OWN))).toBe(read(local(OWN)));
  });

  it("leaves a whole file of this device's the folder has none of to its writer", async () => {
    const { copy } = computer({ kinds: DEVICES_KINDS });

    await copy.ownReady(`${DEVICE_A}/device.json`, 1000);

    expect(fs.existsSync(local(`${DEVICE_A}/device.json`))).toBe(false);
  });

  it("takes in a whole file of this device's that another build changed in the folder since it was sent", async () => {
    const file = `${DEVICE_A}/device.json`;
    const { copy } = computer({ kinds: DEVICES_KINDS });
    write(local(file), '{"name":"one"}');
    copy.wrote(file);
    await copy.settled();
    expect(read(folder(file))).toBe('{"name":"one"}');

    // Written in the folder by a build from before the local copy, at the same size.
    rewriteLater(folder(file), '{"name":"two"}');
    await copy.takeIn(DEVICES_KINDS);

    expect(read(local(file))).toBe('{"name":"two"}');
  });

  it("sends a whole file changed here over the folder's own change, keeping that beside the local copy", async () => {
    const file = `${DEVICE_A}/device.json`;
    const { copy } = computer({ kinds: DEVICES_KINDS });
    write(local(file), '{"name":"one"}');
    copy.wrote(file);
    await copy.settled();

    rewriteLater(folder(file), '{"name":"two"}');
    write(local(file), '{"name":"three"}');
    copy.wrote(file);
    await copy.settled();

    expect(read(folder(file))).toBe('{"name":"three"}');
    // Kept outside the local copy, where no reader of it (the agent
    // reading a chat's notes) comes across it.
    expect(fs.readdirSync(local(DEVICE_A))).toEqual(["device.json"]);
    const asideDir = path.join(dir.path, "asides", "local", DEVICE_A);
    expect(
      fs.readdirSync(asideDir).map((name) => read(path.join(asideDir, name))),
    ).toEqual(['{"name":"two"}']);
  });

  it.skipIf(process.platform === "win32")(
    "sends no notes reached through a link, at the file or at their folder",
    async () => {
      const notes = `ses_1.${DEVICE_A}.md`;
      const file = `${DEVICE_A}/notes/${notes}`;
      const { copy } = computer({ kinds: chatKinds(DEVICE_A) });
      write(path.join(dir.path, "closed", notes), "closed to the agent");
      const send = async () => {
        copy.wrote(file);
        await copy.settled();
      };

      fs.mkdirSync(local(`${DEVICE_A}/notes`), { recursive: true });
      fs.symlinkSync(path.join(dir.path, "closed", notes), local(file));
      await send();
      expect(fs.existsSync(folder(file))).toBe(false);

      fs.rmSync(local(`${DEVICE_A}/notes`), { recursive: true });
      fs.symlinkSync(path.join(dir.path, "closed"), local(`${DEVICE_A}/notes`));
      await send();
      expect(fs.existsSync(folder(file))).toBe(false);

      fs.rmSync(local(`${DEVICE_A}/notes`));
      write(local(file), "# Notes");
      await send();
      expect(read(folder(file))).toBe("# Notes");
    },
  );

  it("downloads only a few of this device's own evicted files at once", async () => {
    const evicted = new Set<string>();
    for (const month of ["01", "02", "03", "04", "05", "06"]) {
      const file = folder(`${DEVICE_A}/activity/2026-${month}.jsonl`);
      write(file, `${month}\n`);
      evicted.add(file);
    }
    let running = 0;
    let most = 0;
    const { copy } = computer({
      download: async (file) => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 10));
        evicted.delete(file);
        running -= 1;
      },
      evicted,
      kinds: [ACTIVITY_KIND],
      ownDownloadsAtOnce: 2,
    });

    await copy.takeIn([ACTIVITY_KIND]);
    await copy.fetched();
    await copy.settled();

    expect(most).toBe(2);
    expect(fs.readdirSync(local(`${DEVICE_A}/activity`)).toSorted()).toEqual(
      ["01", "02", "03", "04", "05", "06"].map(
        (month) => `2026-${month}.jsonl`,
      ),
    );
  });

  it("downloads nothing at a launch that the last one took in, whatever the service evicted since", async () => {
    const theirs = folder(`${DEVICE_B}/bookmarks.jsonl`);
    write(theirs, line(DEVICE_B, 0, "b"));
    const takenIn = new Map<string, TakenInFile>();
    const first = computer({ takenIn: rowsInMemory(takenIn) });
    await first.copy.takeIn([BOOKMARKS]);
    first.copy.close();
    first.evicted.add(theirs);

    const next = computer({
      evicted: first.evicted,
      takenIn: rowsInMemory(takenIn),
    });

    expect(await next.copy.takeIn([BOOKMARKS])).toEqual({ behind: false });
    expect(next.downloads).toEqual([]);
  });

  // Before macOS 14 iCloud Drive evicts a file by renaming it to a
  // placeholder, whose own size and time say nothing of the file's.
  it("downloads nothing the service evicted as a placeholder since it was sent or taken in", async () => {
    const theirs = `${DEVICE_B}/bookmarks.jsonl`;
    const theirsWhole = `${DEVICE_B}/device.json`;
    const ownWhole = `${DEVICE_A}/device.json`;
    write(folder(theirs), line(DEVICE_B, 0, "b"));
    write(folder(theirsWhole), '{"name":"b"}');
    const { copy, downloads } = computer({ kinds: DEVICES_KINDS });
    const store = await openStore(copy);
    await store.apply([set("a")]);
    write(local(ownWhole), '{"name":"a"}');
    copy.wrote(ownWhole);
    await copy.takeIn(DEVICES_KINDS);
    await copy.settled();

    for (const file of [theirs, theirsWhole, OWN, ownWhole]) {
      evictAsPlaceholder(folder(file));
    }
    await copy.takeIn(DEVICES_KINDS);
    await copy.sendChanged();
    await copy.settled();

    expect(downloads).toEqual([]);
  });

  it("downloads a file evicted as a placeholder that grew since it was taken in", async () => {
    const theirs = `${DEVICE_B}/bookmarks.jsonl`;
    write(folder(theirs), line(DEVICE_B, 0, "b"));
    const { copy, downloads } = computer({
      download: (file) => {
        downloads.push(nameInFolder(file));
        write(file, line(DEVICE_B, 0, "b") + line(DEVICE_B, 1, "c"));
        fs.rmSync(placeholderOf(file));
        return Promise.resolve();
      },
    });
    await copy.takeIn([BOOKMARKS]);

    // Appended to on its computer while this one keeps it evicted.
    fs.appendFileSync(folder(theirs), line(DEVICE_B, 1, "c"));
    evictAsPlaceholder(folder(theirs));
    await copy.takeIn([BOOKMARKS]);
    await copy.settled();

    expect(downloads).toEqual([theirs]);
    expect(read(local(theirs))).toBe(
      line(DEVICE_B, 0, "b") + line(DEVICE_B, 1, "c"),
    );
  });

  it("copies another device's whole lines, and the rest once they are whole", async () => {
    const theirs = `${DEVICE_B}/bookmarks.jsonl`;
    const first = line(DEVICE_B, 0, "x");
    const second = line(DEVICE_B, 1, "y");
    const third = line(DEVICE_B, 2, "z");
    // Cut short, as it arrives: copied as far as its last whole line.
    write(folder(theirs), first + second.slice(0, 10));
    const { copy } = computer();
    const store = await openStore(copy);
    await store.look();
    expect(read(local(theirs))).toBe(first);
    // Grown, and cut short again: taken in as far as its last whole line.
    fs.appendFileSync(folder(theirs), second.slice(10) + third.slice(0, 10));
    await store.look();
    expect(read(local(theirs))).toBe(first + second);
    expect([...store.entries().keys()]).toEqual(["x", "y"]);

    fs.appendFileSync(folder(theirs), third.slice(10));
    await store.look();

    expect(read(local(theirs))).toBe(first + second + third);
    expect([...store.entries().keys()]).toEqual(["x", "y", "z"]);
  });

  it.each([
    { damage: "blank", leave: () => "" },
    { damage: "cut short", leave: (whole: string) => whole.slice(0, -5) },
    { damage: "missing", leave: () => undefined },
  ])(
    "keeps another device's lines where the folder's copy of them is $damage, and takes in what it adds once it is whole",
    async ({ leave }) => {
      const { copy } = computer();
      const theirs = `${DEVICE_B}/bookmarks.jsonl`;
      const whole = line(DEVICE_B, 0, "a") + line(DEVICE_B, 1, "b");
      write(folder(theirs), whole);
      await copy.takeIn([BOOKMARKS]);

      const left = leave(whole);
      if (left === undefined) {
        fs.rmSync(folder(theirs));
      } else {
        write(folder(theirs), left);
      }
      await copy.takeIn([BOOKMARKS]);
      expect(read(local(theirs))).toBe(whole);

      const more = whole + line(DEVICE_B, 2, "c");
      write(folder(theirs), more);
      await copy.takeIn([BOOKMARKS]);
      expect(read(local(theirs))).toBe(more);
    },
  );

  it("replaces another device's lines with a folder copy that has others in their place", async () => {
    const { copy } = computer();
    const theirs = `${DEVICE_B}/bookmarks.jsonl`;
    write(folder(theirs), line(DEVICE_B, 0, "a") + line(DEVICE_B, 1, "b"));
    await copy.takeIn([BOOKMARKS]);
    write(folder(theirs), line(DEVICE_B, 0, "other"));
    await copy.takeIn([BOOKMARKS]);
    expect(read(local(theirs))).toBe(line(DEVICE_B, 0, "other"));
  });

  it("follows another device's activity log it cut short or removed, as a clear does, but not one gone with the folder", async () => {
    const record = path.join(dir.path, "workspace.json");
    write(record, "{}");
    const { copy } = computer({ workspaceRecord: record });
    const theirs = `${DEVICE_B}/activity/2026-12.jsonl`;
    write(folder(theirs), "one\ntwo\n");
    await copy.takeIn([ACTIVITY_KIND]);

    write(folder(theirs), "one\n");
    await copy.takeIn([ACTIVITY_KIND]);
    expect(read(local(theirs))).toBe("one\n");

    fs.rmSync(folder(theirs));
    fs.rmSync(record);
    await copy.takeIn([ACTIVITY_KIND]);
    expect(read(local(theirs))).toBe("one\n");

    write(record, "{}");
    await copy.takeIn([ACTIVITY_KIND]);
    expect(fs.existsSync(local(theirs))).toBe(false);
  });

  it("makes no folder again where the workspace folder goes between two files it sends", async () => {
    const record = path.join(folder(), "workspace.json");
    write(record, "{}");
    const sent: CopyWrite[] = [];
    const { copy } = computer({
      onWrote: (each) => {
        if (sent.push(each) === 1) {
          fs.rmSync(folder(), { recursive: true });
        }
      },
      workspaceRecord: record,
    });
    write(local(OWN), line(DEVICE_A, 0, "a"));
    write(local(`${DEVICE_A}/activity/2026-12.jsonl`), "one\n");

    await copy.sendChanged();
    expect(sent).toHaveLength(1);
    expect(fs.existsSync(folder())).toBe(false);
  });

  it("downloads a file the service keeps by name only in the background, and takes it in once it is here", async () => {
    const theirs = `${DEVICE_B}/bookmarks.jsonl`;
    write(folder(theirs), line(DEVICE_B, 0, "x"));
    const { copy, downloads, evicted } = computer();
    evicted.add(folder(theirs));

    expect(await copy.takeIn([BOOKMARKS])).toEqual({ behind: true });
    const store = await openStore(copy);
    await copy.settled();
    await store.look();

    expect(downloads).toEqual([theirs]);
    expect([...store.entries().keys()]).toEqual(["x"]);
  });
});

/**
 * iCloud Drive shows a file another computer changed by name only, at the
 * size and time it had, until its new bytes are downloaded, and shows one it
 * evicted the same way. Each kind is one path of its own through taking in.
 */
describe.each([
  { kind: "lines", kinds: [BOOKMARKS], name: "bookmarks.jsonl" },
  { kind: "whole", kinds: DEVICES_KINDS, name: "device.json" },
])("a file of $kind by name only at the size and time it was", (each) => {
  const theirs = `${DEVICE_B}/${each.name}`;

  /** The versions of the file the service has and has not brought, the next one with each download. */
  function changing() {
    const coming: string[] = [];
    const sync = computer({
      download: (file) => {
        sync.downloads.push(nameInFolder(file));
        const next = coming.shift();
        if (next !== undefined) {
          rewriteLater(file, next);
        }
        sync.evicted.delete(file);
        return Promise.resolve();
      },
      kinds: each.kinds,
    });
    return {
      ...sync,
      changeTo: (text: string) => {
        coming.push(text);
        sync.evicted.add(folder(theirs));
      },
      look: async () => {
        await sync.copy.takeIn(each.kinds);
        await sync.copy.fetched();
        await sync.copy.settled();
      },
    };
  }

  const first = line(DEVICE_B, 0, "a");
  const second = first + line(DEVICE_B, 1, "b");
  const third = second + line(DEVICE_B, 2, "c");

  it("is asked for each time it changed, twice within a minute too", async () => {
    const { changeTo, downloads, look } = changing();
    write(folder(theirs), first);
    await look();
    expect(downloads).toEqual([]);

    changeTo(second);
    await look();
    expect(read(local(theirs))).toBe(second);

    changeTo(third);
    await look();
    expect(read(local(theirs))).toBe(third);
    expect(downloads).toEqual([theirs, theirs]);
  });

  it("is asked for once and never again where it was only evicted", async () => {
    const { downloads, evicted, look } = changing();
    write(folder(theirs), first);
    await look();

    for (let evictions = 0; evictions < 3; evictions++) {
      evicted.add(folder(theirs));
      await look();
      await look();
    }
    expect(downloads).toEqual([theirs]);
  });

  it("is not asked for where it was evicted before this run", async () => {
    const takenIn = rowsInMemory<TakenInFile>();
    const before = computer({ kinds: each.kinds, takenIn });
    write(folder(theirs), first);
    await before.copy.takeIn(each.kinds);
    before.copy.close();

    const { copy, downloads } = computer({
      evicted: new Set([folder(theirs)]),
      kinds: each.kinds,
      takenIn,
    });
    await copy.takeIn(each.kinds);
    await copy.fetched();
    await copy.takeIn(each.kinds);
    expect(downloads).toEqual([]);
  });
});

describe("seeding", () => {
  it("opens over this device's file while another device's download never ends", async () => {
    const theirs = folder(`${DEVICE_B}/bookmarks.jsonl`);
    write(theirs, line(DEVICE_B, 0, "b"));
    const evicted = new Set([theirs]);
    const { copy } = computer({
      download: (file) => {
        if (file === theirs) {
          return new Promise(() => undefined);
        }
        evicted.delete(file);
        return Promise.resolve();
      },
      evicted,
    });
    expect(await copy.takeIn([BOOKMARKS])).toEqual({ behind: true });
    write(folder(OWN), line(DEVICE_A, 0, "mine"));
    evicted.add(folder(OWN));

    await copy.ownReady(OWN, 1000);

    expect(read(local(OWN))).toBe(line(DEVICE_A, 0, "mine"));
  });

  it("clones what the folder has into an empty local copy, and opens from it", async () => {
    write(folder(OWN), line(DEVICE_A, 0, "mine"));
    write(folder(`${DEVICE_B}/bookmarks.jsonl`), line(DEVICE_B, 0, "theirs"));
    const { copy } = computer();
    void copy.start();
    const store = await openStore(copy);
    expect(store.get("mine")).toEqual({ title: "mine" });
    await copy.settled();
    await store.look();

    expect([...store.entries().keys()].toSorted()).toEqual(["mine", "theirs"]);
    expect(read(local(OWN))).toBe(read(folder(OWN)));
    // A store that carries on writes after what the folder had.
    await store.apply([set("next")]);
    await copy.settled();
    expect(read(folder(OWN))).toBe(read(local(OWN)));
    expect(read(local(OWN)).split("\n")[1]).toContain('"seq":1');
  });

  it("sends a whole file written here while the folder's is copied in", async () => {
    const file = `${DEVICE_A}/tab-groups.json`;
    write(folder(file), "from the folder");
    let isWritten = false;
    const { copy } = computer({
      kinds: DEVICES_KINDS,
      onWrote: ({ why }) => {
        if (!isWritten && why === "copied") {
          isWritten = true;
          write(local(file), "written here");
          copy.wrote(file);
        }
      },
    });

    await copy.takeIn(DEVICES_KINDS);
    await copy.settled();

    expect(isWritten).toBe(true);
    expect(read(local(file))).toBe("written here");
    expect(read(folder(file))).toBe("written here");
  });

  it("refuses to open over this device's file while it is kept by name only, and opens once it is here", async () => {
    write(folder(OWN), line(DEVICE_A, 0, "mine"));
    const evicted = new Set([folder(OWN)]);
    // Its download never ends while the open waits.
    let arrive = () => undefined as void;
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const slow = new RecordsCopy({
      device: DEVICE_A,
      download: async (file) => {
        await arrived;
        evicted.delete(file);
      },
      folderDir: folder(),
      isKeptByNameOnly: (file) => evicted.has(file),
      kinds: [BOOKMARKS],
      localDir: local(),
      positions: rowsInMemory(),
    });
    opened.push(slow);

    await expect(slow.ownReady(OWN, 20)).rejects.toThrow(/could not be read/);
    expect(fs.existsSync(local(OWN))).toBe(false);

    arrive();
    await slow.fetched();
    // Here now, so only a loaded machine makes the seed slow.
    await slow.ownReady(OWN, 5000);
    expect(read(local(OWN))).toBe(read(folder(OWN)));
  });

  it("lists the folders kept by name only above this device's file before it says none is there", async () => {
    fs.mkdirSync(folder(DEVICE_B), { recursive: true });
    // As macOS fails a read under a folder with no listing yet.
    let listed = false;
    const realStat = fs.promises.stat;
    vi.spyOn(fs.promises, "stat").mockImplementation((async (
      file: string,
      ...rest: []
    ) => {
      if (!listed && String(file).startsWith(folder() + path.sep)) {
        throw Object.assign(new Error("Resource deadlock avoided"), {
          code: "EDEADLK",
          path: file,
        });
      }
      return realStat(file, ...rest);
    }) as typeof fs.promises.stat);
    const copy = new RecordsCopy({
      device: DEVICE_A,
      downloadListing: (asked) => {
        listed ||= asked === folder();
        return Promise.resolve();
      },
      folderDir: folder(),
      kinds: [BOOKMARKS],
      localDir: local(),
      positions: rowsInMemory(),
    });
    opened.push(copy);

    await copy.ownReady(OWN, 5000);
    expect(read(local(OWN))).toBe("");
  });

  it("sets aside, rather than clones in, this device's file an older build wrote after a store opened over none", async () => {
    const { copy } = computer();
    const store = await openStore(copy);
    write(folder(OWN), line(DEVICE_A, 0, "older"));
    await store.look();
    await store.apply([set("a")]);
    await copy.settled();
    await store.look();

    // One seq 0 in the file the store writes: a second would be skipped.
    expect(read(local(OWN))).toBe(line(DEVICE_A, 0, "a"));
    expect(asides()).toHaveLength(1);
    expect([...foldOf(folder()).keys()].toSorted()).toEqual(["a", "older"]);
    expect([...store.entries().keys()].toSorted()).toEqual(["a", "older"]);
  });
});

describe.skipIf(process.platform === "win32")(
  "a file in the folder whose read never returns",
  () => {
    const stuck: { file: string; release: () => void }[] = [];
    /** A file whose read never returns until the test is done. */
    const stick = (file: string) => {
      stuck.push({ file, ...stuckFile(file) });
    };
    afterEach(async () => {
      // Let go, and gone, so what follows the read does not wait on it again.
      for (const { file, release } of stuck.splice(0)) {
        release();
        fs.rmSync(file);
      }
      // What waited on it ends before the folder goes.
      for (const each of opened) {
        if (each instanceof RecordsCopy) {
          await each.settled();
        }
      }
    });

    it("holds up neither opening a store nor writing to it, when it is another device's", async () => {
      fs.mkdirSync(folder(DEVICE_B), { recursive: true });
      stick(folder(`${DEVICE_B}/bookmarks.jsonl`));
      const { copy } = computer();
      void copy.start();

      const store = await openStore(copy);
      await store.apply([set("a")]);

      expect(store.get("a")).toEqual({ title: "a" });
    });

    it("holds up neither opening a store nor writing to it, when it is this device's own and the copy has it", async () => {
      write(local(OWN), line(DEVICE_A, 0, "mine"));
      fs.mkdirSync(folder(DEVICE_A), { recursive: true });
      stick(folder(OWN));
      const { copy } = computer();
      void copy.start();

      const store = await openStore(copy);
      await store.apply([set("a")]);

      expect([...store.entries().keys()].toSorted()).toEqual(["a", "mine"]);
    });

    it("passes over another device's file whose read is held up, starts no second read of it, and goes on sending and taking in", async () => {
      fs.mkdirSync(folder(DEVICE_B), { recursive: true });
      stick(folder(`${DEVICE_B}/bookmarks.jsonl`));
      write(folder(`${DEVICE_C}/bookmarks.jsonl`), line(DEVICE_C, 0, "c"));
      const { copy } = computer({ folderMs: 200 });
      const store = await openStore(copy);

      expect(await copy.takeIn([BOOKMARKS])).toEqual({ behind: true });
      await store.apply([set("a")]);
      await copy.settled();

      expect(read(folder(OWN))).toBe(read(local(OWN)));
      expect(read(local(`${DEVICE_C}/bookmarks.jsonl`))).toBe(
        line(DEVICE_C, 0, "c"),
      );
      // Still held up: passed over at once, where a second read would wait its time out.
      const started = performance.now();
      expect(await copy.takeIn([BOOKMARKS])).toEqual({ behind: true });
      expect(performance.now() - started).toBeLessThan(200);
    });

    it("fails opening in time, rather than waiting, when this device's own is all there is", async () => {
      fs.mkdirSync(folder(DEVICE_A), { recursive: true });
      stick(folder(OWN));
      const { copy } = computer();

      await expect(copy.ownReady(OWN, 50)).rejects.toThrow(/could not be read/);
    });
  },
);

describe("a move cut short", () => {
  it("merges a folder left under a temporary name into what the removal keeps", async () => {
    const kept = path.join(dir.path, "kept");
    const temp = path.join(kept, `.${DEVICE_A}.abcd1234.tmp`);
    const text = "kept aside\n";
    fs.mkdirSync(temp, { recursive: true });
    fs.writeFileSync(path.join(temp, "bookmarks.jsonl"), text);
    const { copy } = computer({ trashedFromFolderDir: kept });

    await copy.keepTakenInAfterTrash(DEVICE_A, path.join(dir.path, "gone"));
    expect(
      fs.readFileSync(path.join(kept, DEVICE_A, "bookmarks.jsonl"), "utf8"),
    ).toBe(text);
    expect(fs.existsSync(temp)).toBe(false);
  });
});
