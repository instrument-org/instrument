import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { type DeviceId } from "../records/device-id";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { planDeliveries, simulateChat } from "../records/fake-sync";
import { parseRecordFileName } from "../records/file-names";
import { foldChat } from "../records/fold";
import { createRandom, type Random } from "../records/seeded-random";
import { icloudPlaceholder } from "../../test/helpers/icloud-placeholder";
import { placeholderOf } from "../workspace-files";
import { chatKinds, chatsLayout } from "./chat-files";
import { RecordsCopy, type RecordsCopyOptions } from "./records-copy";
import { rowsInMemory } from "./sent-positions";

/**
 * Two computers, each with a local copy of a chat and the copier between it
 * and one workspace folder, and a third device whose files a sync engine
 * delivers to the folder the way `fake-sync.ts` does (in pieces, again, as
 * conflict copies, evicted), every file in the folder evicted at random
 * besides, either in place as macOS 14 and later do or as iCloud Drive's
 * `.<name>.icloud` placeholder before them. However it goes, the folder and both local copies fold to the
 * chat every device wrote, the files written once and rewritten whole
 * reach the other computer as they are, and a new computer seeding from the
 * folder, with files evicted, lists the chat only once it has it whole.
 */

const dir = withTempDir("chats-copy-sync");
const SEEDS = Number(process.env.CHATS_COPY_SEEDS ?? 8);
const CHAT = "2026-12-01-trip-plans-7k3q";

/**
 * A shared folder and the files in it a sync service keeps by name only:
 * in place, or each as its placeholder where `placeholders`.
 */
function workspaceFolder(root: string, placeholders = false) {
  const folder = path.join(root, "folder");
  fs.mkdirSync(path.join(folder, CHAT), { recursive: true });
  const evicted = new Set<string>();
  /** What each file evicted as a placeholder holds, for its download. */
  const kept = new Map<string, Buffer>();
  return {
    evict: (file: string) => {
      if (placeholders && fs.existsSync(file)) {
        const bytes = fs.readFileSync(file);
        kept.set(file, bytes);
        fs.rmSync(file);
        fs.writeFileSync(
          placeholderOf(file),
          icloudPlaceholder(path.basename(file), bytes.length),
        );
      }
      evicted.add(file);
    },
    evicted,
    folder,
    placeholders,
    /** The file here again: downloaded, or delivered anew. */
    restore: (file: string) => {
      evicted.delete(file);
      if (!placeholders || !fs.existsSync(placeholderOf(file))) {
        return;
      }
      if (!fs.existsSync(file)) {
        fs.writeFileSync(file, kept.get(file) ?? Buffer.alloc(0));
      }
      fs.rmSync(placeholderOf(file));
      kept.delete(file);
    },
  };
}

/** A computer: its local copy and its copier, as `copier.ts` makes them. */
function computer(
  root: string,
  name: string,
  device: DeviceId,
  {
    evicted,
    folder,
    placeholders,
    restore,
  }: ReturnType<typeof workspaceFolder>,
  options: Partial<RecordsCopyOptions> = {},
) {
  const local = path.join(root, name);
  const chatsDir = path.join(local, "chats");
  const kinds = chatKinds(device);
  const copy = new RecordsCopy({
    device,
    download: (file) => {
      restore(file);
      return Promise.resolve();
    },
    folderDir: folder,
    isKeptByNameOnly: (file) => !placeholders && evicted.has(file),
    kinds,
    layout: chatsLayout({
      arrivingDir: path.join(local, "arriving"),
      chatsDir,
      removingDir: path.join(local, "removing"),
      trashedDir: path.join(local, "trashed"),
    }),
    localDir: chatsDir,
    positions: rowsInMemory(),
    sendDelayMs: 0,
    steadyMs: 0,
    takenIn: rowsInMemory(),
    ...options,
  });
  return {
    chatDir: path.join(chatsDir, CHAT),
    arrivingDir: path.join(local, "arriving", CHAT),
    copy,
    /** Takes in what the folder has, as a look does. */
    look: () => copy.takeIn(kinds),
    /** Looks and sends until nothing is left, as many looks as files are still evicted. */
    settle: async () => {
      for (let n = 0; n < 50; n++) {
        await copy.takeIn(kinds);
        await copy.settled();
        if (evicted.size === 0) {
          break;
        }
      }
      await copy.takeIn(kinds);
      await copy.settled();
    },
  };
}

/** Every file in a chat folder, by its path there with `/` between parts on every platform, a temporary one left out. */
function filesIn(chatDir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  if (!fs.existsSync(chatDir)) {
    return files;
  }
  for (const entry of fs.readdirSync(chatDir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isFile() && !entry.name.startsWith(".")) {
      const file = path.join(entry.parentPath, entry.name);
      files.set(
        path.relative(chatDir, file).split(path.sep).join("/"),
        fs.readFileSync(file),
      );
    }
  }
  return files;
}

function foldOf(chatDir: string) {
  return foldChat(
    [...filesIn(chatDir)]
      .filter(([name]) => parseRecordFileName(name) !== undefined)
      .map(([name, bytes]) => ({ bytes, name })),
  );
}

/** The next whole-line length of a file past `from`, or its whole length. */
function nextLines(random: Random, bytes: Uint8Array, from: number): number {
  const ends: number[] = [];
  for (let at = from; at < bytes.length; at++) {
    if (bytes[at] === 0x0a) {
      ends.push(at + 1);
    }
  }
  return ends.length === 0 ? bytes.length : random.pick(ends);
}

function write(file: string, bytes: Uint8Array) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

async function run(seed: number, root: string, placeholders: boolean) {
  const random = createRandom(seed);
  const { files } = simulateChat(random);
  const devices = [
    ...new Set(
      [...files.keys()].flatMap(
        (name) => parseRecordFileName(name)?.device ?? [],
      ),
    ),
  ].toSorted();
  const [deviceA, deviceC] = devices;
  if (!deviceA || !deviceC) {
    throw new Error("The simulated chat has fewer than two devices");
  }
  const shared = workspaceFolder(root, placeholders);
  const a = computer(root, "a", deviceA, shared);
  const c = computer(root, "c", deviceC, shared);
  const inFolder = (name: string) => path.join(shared.folder, CHAT, name);

  // What only one computer writes besides its records: a blob and its state
  // and notes on the first, an attachment in a folder on the second.
  const blob = `blobs/sha256-${seed.toString(16).padStart(8, "0")}.png`;
  const extras: [ReturnType<typeof computer>, string, Uint8Array][] = [
    [a, blob, Buffer.from(`picture ${seed}`)],
    [a, `state.${deviceA}.json`, Buffer.from(`{"tabs":[${seed}]}\n`)],
    [a, `notes/ses_1.${deviceA}.md`, Buffer.from(`# Notes ${seed}`)],
    [c, "attachments/trip/photo.jpg", Buffer.from(`photo ${seed}`)],
  ];

  // Each computer's own files, written into its local copy a few lines at
  // a time; every other device's delivered to the folder by the sync engine.
  const written = new Map<string, number>();
  const ownSteps = new Map<ReturnType<typeof computer>, (() => void)[]>([
    [a, []],
    [c, []],
  ]);
  for (const [name, bytes] of files) {
    const device = parseRecordFileName(name)?.device;
    const owner = device === deviceA ? a : device === deviceC ? c : undefined;
    if (!owner) {
      continue;
    }
    for (let n = 0; n < 4; n++) {
      ownSteps.get(owner)?.push(() => {
        const from = written.get(name) ?? 0;
        const to = n === 3 ? bytes.length : nextLines(random, bytes, from);
        if (to <= from) {
          return;
        }
        fs.mkdirSync(owner.chatDir, { recursive: true });
        fs.appendFileSync(
          path.join(owner.chatDir, name),
          bytes.subarray(from, to),
        );
        written.set(name, to);
        owner.copy.wrote(`${CHAT}/${name}`);
      });
    }
  }
  const others = new Map(
    [...files].filter(([name]) => {
      const device = parseRecordFileName(name)?.device;
      return device !== deviceA && device !== deviceC;
    }),
  );
  const deliveries = planDeliveries(random, others);

  // Steps run in an order the seed draws, each device's own in order.
  const queues = [
    ...ownSteps.values(),
    deliveries.map((delivery) => () => {
      const name = delivery.kind === "copy" ? delivery.copy : delivery.name;
      const file = inFolder(name);
      if (delivery.kind === "evict") {
        shared.evict(file);
      } else if (delivery.kind === "grow" || delivery.kind === "copy") {
        const bytes = (others.get(delivery.name) ?? new Uint8Array()).subarray(
          0,
          delivery.size,
        );
        const size = fs.existsSync(file) ? fs.statSync(file).size : -1;
        if (size < bytes.length) {
          write(file, bytes);
        }
        shared.restore(file);
      }
    }),
    extras.map(([owner, name, bytes]) => () => {
      write(path.join(owner.chatDir, name), bytes);
      void owner.copy.sendGroup(CHAT);
    }),
  ];
  for (;;) {
    const waiting = queues.filter((queue) => queue.length > 0);
    if (waiting.length === 0) {
      break;
    }
    random.pick(waiting).shift()?.();
    if (random.chance(0.15)) {
      // The service evicts any file in the folder, a sent one included.
      const names = fs
        .readdirSync(path.join(shared.folder, CHAT))
        .filter((name) => name.endsWith(".jsonl"));
      if (names.length > 0) {
        shared.evict(inFolder(random.pick(names)));
      }
    }
    if (random.chance(0.3)) {
      await random.pick([a, c]).look();
    }
    if (random.chance(0.3)) {
      await random.pick([a, c]).copy.settled();
    }
  }
  await a.settle();
  await c.settle();
  await a.settle();

  const chat = foldChat([...files].map(([name, bytes]) => ({ bytes, name })));
  // Each file the folder still keeps by name only, as a reader of it would get it.
  for (const file of shared.evicted) {
    shared.restore(file);
  }
  expect(foldOf(path.join(shared.folder, CHAT))).toEqual(chat);
  expect(foldOf(a.chatDir)).toEqual(chat);
  expect(foldOf(c.chatDir)).toEqual(chat);
  for (const [, name, bytes] of extras) {
    expect(filesIn(a.chatDir).get(name)).toEqual(Buffer.from(bytes));
    expect(filesIn(c.chatDir).get(name)).toEqual(Buffer.from(bytes));
  }

  // A new computer: everything in the folder, some of it evicted.
  for (const name of filesIn(path.join(shared.folder, CHAT)).keys()) {
    if (random.chance(0.3)) {
      shared.evict(inFolder(name));
    }
  }
  const stillEvicted = [...shared.evicted].some((file) =>
    file.endsWith(".jsonl"),
  );
  const d = computer(root, "d", devices.at(-1) ?? deviceA, shared);
  // Taken in without the downloads it asked for: kept off the list until whole.
  const download = new Set(shared.evicted);
  await d.look();
  if (stillEvicted) {
    expect(fs.existsSync(d.chatDir)).toBe(false);
  }
  for (const file of download) {
    shared.restore(file);
  }
  await d.settle();
  expect(fs.existsSync(d.arrivingDir)).toBe(false);
  expect(foldOf(d.chatDir)).toEqual(chat);
  for (const [, name, bytes] of extras) {
    expect(filesIn(d.chatDir).get(name)).toEqual(Buffer.from(bytes));
  }

  for (const each of [a, c, d]) {
    each.copy.close();
  }
}

describe(
  "a chat's local copies and the workspace folder",
  { timeout: 60_000 },
  () => {
    it.each([
      ["in place", false],
      ["as placeholders", true],
    ])(
      "fold to the same chat on every computer, however the sync engine delivers and evicts %s",
      async (way, placeholders) => {
        expect.hasAssertions();
        for (let seed = 1; seed <= SEEDS; seed++) {
          const root = path.join(dir.path, `${way}-seed-${seed}`);
          try {
            await run(seed, root, placeholders);
          } catch (error) {
            if (error instanceof Error) {
              error.message = `seed ${seed}: ${error.message}`;
            }
            throw error;
          }
        }
      },
    );
  },
);

describe("a chat's files on their way", () => {
  it("sends a file written once only when it has stopped changing", async () => {
    const root = path.join(dir.path, "being-written");
    const shared = workspaceFolder(root);
    const a = computer(root, "a", DEVICE_A, shared, { steadyMs: 300 });
    const photo = path.join(a.chatDir, "attachments", "trip", "photo.jpg");
    const inFolder = path.join(
      shared.folder,
      CHAT,
      "attachments/trip/photo.jpg",
    );

    // The watch fires partway through a write that goes on.
    write(photo, Buffer.from("half a "));
    await a.copy.sendGroup(CHAT);
    fs.appendFileSync(photo, "photo");
    await a.copy.settled();
    expect(fs.existsSync(inFolder)).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 400));
    await a.copy.settled();
    expect(fs.readFileSync(inFolder, "utf8")).toBe("half a photo");
    a.copy.close();
  });

  it("flushes a file written once to disk before it takes its place, sent or taken in", async () => {
    const root = path.join(dir.path, "flushed");
    const shared = workspaceFolder(root);
    const a = computer(root, "a", DEVICE_A, shared);
    const b = computer(root, "b", DEVICE_B, shared);
    const blob = "blobs/sha256-0001.png";
    write(path.join(a.chatDir, blob), Buffer.from("a picture"));

    // Each file flushed, and each temporary file put in its place.
    const events: string[] = [];
    const { link, open, rename } = fs.promises;
    vi.spyOn(fs.promises, "open").mockImplementation(async (file, ...rest) => {
      const handle = await open(file, ...rest);
      const sync = handle.sync.bind(handle);
      handle.sync = () => {
        events.push(`sync ${String(file)}`);
        return sync();
      };
      return handle;
    });
    vi.spyOn(fs.promises, "rename").mockImplementation((from, to) => {
      events.push(`place ${String(from)} ${String(to)}`);
      return rename(from, to);
    });
    vi.spyOn(fs.promises, "link").mockImplementation((from, to) => {
      events.push(`place ${String(from)} ${String(to)}`);
      return link(from, to);
    });
    await a.settle();
    await b.settle();
    vi.restoreAllMocks();

    const placedAt = (to: string) => {
      const at = events.findIndex((event) => event.endsWith(` ${to}`));
      const temp = events[at]?.split(" ")[1];
      return { at, flushed: events.indexOf(`sync ${temp}`) };
    };
    for (const to of [
      path.join(shared.folder, CHAT, blob),
      path.join(b.arrivingDir, blob),
    ]) {
      const { at, flushed } = placedAt(to);
      expect(at).toBeGreaterThan(-1);
      expect(flushed).toBeGreaterThan(-1);
      expect(flushed).toBeLessThan(at);
    }
    a.copy.close();
    b.copy.close();
  });
});
