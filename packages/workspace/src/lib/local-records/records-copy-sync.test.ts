import fs from "node:fs";
import path from "node:path";
import { parallel } from "radashi";
import { describe, expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { type Delivery, planDeliveries } from "../records/fake-sync";
import { createRandom } from "../records/seeded-random";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { SyncedFold } from "../synced-store/synced-fold";
import {
  isSyncedFileName,
  readSyncedLines,
  type SyncedRecord,
  syncedLine,
} from "../synced-store/synced-record";
import {
  openSyncedStore,
  type SyncedStore,
} from "../synced-store/synced-store";
import { syncedKind } from "./device-files";
import { RecordsCopy } from "./records-copy";
import { rowsInMemory, type SentPosition } from "./sent-positions";

/**
 * This computer's local copy and a workspace folder a sync engine keeps,
 * through every ordering a seed draws of: writes here, another device's file
 * arriving the way `fake-sync.ts` delivers one (in pieces, again, as
 * conflict copies, evicted), this device's own file evicted, an older build
 * of this device writing in place in the folder (a downgrade, then the
 * upgrade back), a backup of the folder put back, a quit and a launch, and a
 * new computer seeding from the folder. However it goes, no line anyone
 * wrote is lost from the folder, and the folder, the local copy and the
 * open store all fold to the same bookmarks.
 */

const dir = withTempDir("records-copy-sync");
const SEEDS = Number(process.env.RECORDS_COPY_SEEDS ?? 25);
const T0 = Date.parse("2026-12-01T12:00:00.000Z");
const BOOKMARKS = syncedKind("bookmarks");
const OWN = `${DEVICE_A}/bookmarks.jsonl`;
const THEIRS = `${DEVICE_B}/bookmarks.jsonl`;
const KEYS = ["k0", "k1", "k2", "k3", "k4"];

function lineOf(record: SyncedRecord): string {
  return syncedLine(record);
}

function linesIn(bytes: Uint8Array): string[] {
  return readSyncedLines(bytes).map(({ line }) => `${line}\n`);
}

/** Every file of the store in a devices folder, by path. */
function storeFiles(devicesDir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const device of fs.readdirSync(devicesDir)) {
    for (const name of fs.readdirSync(path.join(devicesDir, device))) {
      if (isSyncedFileName(name, "bookmarks")) {
        const file = path.join(devicesDir, device, name);
        files.set(file, fs.readFileSync(file));
      }
    }
  }
  return files;
}

function foldOf(files: Iterable<[string, Uint8Array]>): Map<string, unknown> {
  const fold = new SyncedFold();
  for (const [name, bytes] of files) {
    fold.add(name, bytes);
  }
  return fold.entries();
}

async function run(seed: number, root: string) {
  const random = createRandom(seed);
  const folder = (file = "") => path.join(root, "folder", file);
  const local = (file = "") => path.join(root, "local", file);
  fs.mkdirSync(folder(), { recursive: true });
  const evicted = new Set<string>();
  const positions = new Map<string, SentPosition>();
  /** Every line any writer wrote. */
  const written = new Set<string>();
  let clock = T0;

  const launch = async () => {
    const copy = new RecordsCopy({
      device: DEVICE_A,
      download: (file) => {
        evicted.delete(file);
        return Promise.resolve();
      },
      folderDir: folder(),
      isKeptByNameOnly: (file) => evicted.has(file),
      kinds: [BOOKMARKS],
      localDir: local(),
      now: () => clock,
      positions: rowsInMemory(positions),
      sendDelayMs: 0,
    });
    void copy.start();
    const store = await openSyncedStore({
      copy: { kind: BOOKMARKS, records: copy },
      device: DEVICE_A,
      devicesDir: local(),
      domain: "bookmarks",
      now: () => clock,
      watch: false,
    });
    return { copy, store };
  };
  let { copy, store }: { copy: RecordsCopy; store: SyncedStore } =
    await launch();
  const quit = async () => {
    store.close();
    copy.close();
    // What was under way ends; what was waiting is not sent.
    await copy.settled();
  };
  const noteOwn = () => {
    if (fs.existsSync(local(OWN))) {
      for (const each of linesIn(fs.readFileSync(local(OWN)))) {
        written.add(each);
      }
    }
  };

  // The other device's whole file, and the way its sync engine delivers it.
  const theirs = Array.from({ length: random.int(2, 10) }, (_, seq) =>
    lineOf({
      at: new Date(T0 + random.int(0, 60_000)),
      device: DEVICE_B,
      key: random.pick(KEYS),
      seq,
      t: "set",
      value: { title: `b${seq}` },
    }),
  );
  for (const each of theirs) {
    written.add(each);
  }
  const theirBytes = Buffer.from(theirs.join(""));
  const deliveries = planDeliveries(random, new Map([[THEIRS, theirBytes]]));
  const deliver = (delivery: Delivery) => {
    const file = folder(
      delivery.kind === "copy" ? delivery.copy : delivery.name,
    );
    switch (delivery.kind) {
      case "grow":
      case "copy":
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, theirBytes.subarray(0, delivery.size));
        evicted.delete(file);
        break;
      case "evict":
        if (fs.existsSync(file)) {
          evicted.add(file);
        }
        break;
      case "again":
        if (fs.existsSync(file) && !evicted.has(file)) {
          fs.writeFileSync(file, fs.readFileSync(file));
        }
        break;
    }
  };

  /** The folder's copy of this device's file each time it was looked at, and since when a restore may go back to. */
  const backups: Buffer[] = [];
  let restorableFrom = 0;

  for (let step = random.int(10, 40); step > 0; step--) {
    clock += random.int(0, 2000);
    const action = random.int(0, 99);
    if (action < 35) {
      const key = random.pick(KEYS);
      await store.apply([
        random.chance(0.2)
          ? { key, t: "del" }
          : { key, t: "set", value: { title: `a${step}` } },
      ]);
      noteOwn();
      continue;
    }
    // The folder changes only between sends, as a sync engine's downloads
    // and an older build's writes land between this build's.
    await copy.settled();
    const own = folder(OWN);
    if (action < 55) {
      const next = deliveries.shift();
      if (next) {
        deliver(next);
      }
    } else if (action < 62) {
      // An older build of this device, writing in place.
      evicted.delete(own);
      const bytes = fs.existsSync(own) ? fs.readFileSync(own) : Buffer.alloc(0);
      let seq = readSyncedLines(bytes).at(-1)?.record.seq ?? -1;
      const older = Array.from({ length: random.int(1, 3) }, () =>
        lineOf({
          at: new Date(clock),
          device: DEVICE_A,
          key: random.pick(KEYS),
          seq: (seq += 1),
          t: "set",
          value: { title: `older${seq}` },
        }),
      );
      fs.mkdirSync(path.dirname(own), { recursive: true });
      const end = bytes.length > 0 && bytes.at(-1) !== 0x0a ? "\n" : "";
      fs.appendFileSync(own, end + older.join(""));
      for (const each of older) {
        written.add(each);
      }
      // A backup from before this would take back lines only the folder had.
      restorableFrom = backups.length;
      backups.push(fs.readFileSync(own));
    } else if (action < 68) {
      // A backup put back over this device's file.
      if (backups.length > restorableFrom) {
        const backup = backups[random.int(restorableFrom, backups.length - 1)];
        if (backup) {
          evicted.delete(own);
          fs.writeFileSync(own, backup);
        }
      }
    } else if (action < 74) {
      if (fs.existsSync(own)) {
        evicted.add(own);
      }
    } else if (action < 80) {
      // A conflict copy of this device's file, beside it.
      if (fs.existsSync(own) && !evicted.has(own)) {
        const bytes = fs.readFileSync(own);
        fs.writeFileSync(
          folder(`${DEVICE_A}/bookmarks 2.jsonl`),
          bytes.subarray(0, random.int(0, bytes.length)),
        );
      }
    } else if (action < 88) {
      if (fs.existsSync(own) && !evicted.has(own)) {
        backups.push(fs.readFileSync(own));
      }
    } else if (action < 96) {
      await quit();
      ({ copy, store } = await launch());
    } else {
      // A new computer, once this one has seen the folder as it stands
      // and its sending is done.
      await store.look();
      await copy.settled();
      noteOwn();
      await quit();
      fs.rmSync(local(), { force: true, recursive: true });
      positions.clear();
      ({ copy, store } = await launch());
    }
    if (action >= 35 && random.chance(0.5)) {
      // The watch sees the folder change.
      await store.look();
    }
  }

  for (const next of deliveries) {
    deliver(next);
  }
  evicted.clear();
  noteOwn();
  await copy.settled();
  await store.look();
  await copy.settled();
  await store.look();
  noteOwn();

  const inFolder = storeFiles(folder());
  const foldedLines = new Set(
    [...inFolder.values()].flatMap((bytes) => linesIn(bytes)),
  );
  const expected = foldOf(
    [...written].map((each, index) => [`line-${index}`, Buffer.from(each)]),
  );
  return {
    expected,
    folder: foldOf(inFolder),
    local: foldOf(storeFiles(local())),
    lost: [...written].filter((each) => !foldedLines.has(each)),
    store: store.entries(),
    stop: quit,
  };
}

/** Seeds run at once: each has its own folders, and most of its time is spent waiting on the disk. */
const AT_ONCE = 5;

async function check(seed: number) {
  const root = fs.mkdtempSync(path.join(dir.path, `seed-${seed}-`));
  const result = await run(seed, root);
  try {
    expect(result.lost).toEqual([]);
    expect(result.folder).toEqual(result.expected);
    expect(result.local).toEqual(result.expected);
    expect(result.store).toEqual(result.expected);
  } catch (error) {
    if (error instanceof Error) {
      error.message = `seed ${seed}: ${error.message}`;
    }
    throw error;
  } finally {
    await result.stop();
  }
}

describe("a local copy and a folder a sync engine keeps", () => {
  it(
    "lose no line, and fold to the same bookmarks in the folder, the local copy and the store, in every ordering",
    async () => {
      const seeds = Array.from({ length: SEEDS }, (_, index) => index + 1);
      await parallel(AT_ONCE, seeds, check);
    },
    SEEDS * 100 + 5000,
  );
});
