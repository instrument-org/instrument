import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const APPLE_EPOCH_MS = 978_307_200_000;

type Value = boolean | Date | string | Value[] | { [key: string]: Value };

/** A binary property list of `value`, as macOS writes one, with two-byte references throughout. */
export function binaryPlist(value: Value): Buffer {
  const objects: Buffer[] = [];
  const marker = (kind: number, count: number) =>
    count < 15
      ? Buffer.from([(kind << 4) | count])
      : Buffer.from([(kind << 4) | 0xf, 0x11, count >> 8, count & 0xff]);
  const refs = (values: Value[]) => {
    const buffer = Buffer.alloc(values.length * 2);
    for (const [index, each] of values.entries()) {
      buffer.writeUInt16BE(add(each), index * 2);
    }
    return buffer;
  };
  const encoded = (each: Value): Buffer => {
    if (typeof each === "boolean") {
      return Buffer.from([each ? 0x09 : 0x08]);
    }
    if (typeof each === "string") {
      const wide = Buffer.from(each, "utf16le").swap16();
      return Buffer.concat([marker(0x6, each.length), wide]);
    }
    if (each instanceof Date) {
      const buffer = Buffer.alloc(9);
      buffer.writeUInt8(0x33, 0);
      buffer.writeDoubleBE((each.getTime() - APPLE_EPOCH_MS) / 1000, 1);
      return buffer;
    }
    if (Array.isArray(each)) {
      return Buffer.concat([marker(0xa, each.length), refs(each)]);
    }
    return Buffer.concat([
      marker(0xd, Object.keys(each).length),
      refs(Object.keys(each)),
      refs(Object.values(each)),
    ]);
  };
  const add = (each: Value): number => {
    const index = objects.push(Buffer.alloc(0)) - 1;
    objects[index] = encoded(each);
    return index;
  };
  add(value);
  const header = Buffer.from("bplist00");
  const offsets = Buffer.alloc(objects.length * 4);
  let at = header.length;
  for (const [index, object] of objects.entries()) {
    offsets.writeUInt32BE(at, index * 4);
    at += object.length;
  }
  const trailer = Buffer.alloc(32);
  trailer.writeUInt8(4, 6);
  trailer.writeUInt8(2, 7);
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(BigInt(at), 24);
  return Buffer.concat([header, ...objects, offsets, trailer]);
}

const leaf = (
  title: string,
  url: string,
  more: Record<string, Value> = {},
) => ({
  URIDictionary: { title },
  URLString: url,
  WebBookmarkType: "WebBookmarkTypeLeaf",
  WebBookmarkUUID: `uuid-${title}`,
  ...more,
});

const list = (title: string, children: Value[]) => ({
  Children: children,
  Title: title,
  WebBookmarkType: "WebBookmarkTypeList",
  WebBookmarkUUID: `uuid-${title}`,
});

/** Safari's bookmarks as it stores them: Favorites, the Bookmarks menu, a folder beside them and the Reading List. */
export const SAFARI_BOOKMARKS: Value = {
  Children: [
    {
      Title: "History",
      WebBookmarkIdentifier: "History",
      WebBookmarkType: "WebBookmarkTypeProxy",
      WebBookmarkUUID: "uuid-History",
    },
    list("BookmarksBar", [
      leaf("Tide tables", "https://tides.example.com/harbor"),
      list("Recipes", [
        leaf("Crêpes", "https://food.example.com/cr%C3%AApes"),
        list("Bread", [leaf("Rye loaf", "https://food.example.com/rye")]),
      ]),
    ]),
    list("BookmarksMenu", [leaf("Bus times", "https://bus.example.org/")]),
    // Straight in Bookmarks, in no folder.
    leaf("Harbor cam", "https://cam.example.org/", {
      dateAdded: new Date("2026-10-01T08:00:00Z"),
      previewText: "Live from the ferry landing.",
    }),
    list("Camping", [leaf("Pine Lake sites", "https://pine.example.org/")]),
    list("com.apple.ReadingList", [
      leaf("Sharpening a chisel", "https://wood.example.com/chisel", {
        ReadingList: {
          DateAdded: new Date("2026-10-06T14:30:00Z"),
          PreviewText: "Start with a flat back.",
        },
      }),
      leaf("Choosing a kayak", "https://boats.example.com/kayak", {
        ReadingList: {
          DateAdded: new Date("2026-09-01T09:00:00Z"),
          DateLastViewed: new Date("2026-09-02T09:00:00Z"),
        },
      }),
    ]),
  ],
  Title: "",
  WebBookmarkFileVersion: "1",
  WebBookmarkType: "WebBookmarkTypeList",
  WebBookmarkUUID: "uuid-root",
};

/** One visit as `History.db` stores it. */
interface StoredVisit {
  /** When, as an ISO time. */
  at: string;
  /** Whether the address passed the person on to another. */
  passedOn?: boolean;
  title?: string;
  url: string;
}

/**
 * Writes a `Library/Safari` folder as Safari keeps one. The history is
 * answered open, so its rows stay in the write-ahead log until the test
 * closes it.
 */
export function writeSafariLibrary(
  folder: string,
  visits: StoredVisit[],
  bookmarks: Buffer = binaryPlist(SAFARI_BOOKMARKS),
): DatabaseSync {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "Bookmarks.plist"), bookmarks);
  const database = new DatabaseSync(path.join(folder, "History.db"));
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE history_items (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE);
    CREATE TABLE history_visits (id INTEGER PRIMARY KEY, history_item INTEGER NOT NULL, visit_time REAL NOT NULL, title TEXT NULL, redirect_destination INTEGER NULL);
  `);
  for (const { at, passedOn, title, url } of visits) {
    database
      .prepare("INSERT OR IGNORE INTO history_items (url) VALUES (?)")
      .run(url);
    database
      .prepare(
        "INSERT INTO history_visits (history_item, visit_time, title, redirect_destination) SELECT id, ?, ?, ? FROM history_items WHERE url = ?",
      )
      .run(
        (Date.parse(at) - APPLE_EPOCH_MS) / 1000,
        title ?? null,
        passedOn === true ? 1 : null,
        url,
      );
  }
  return database;
}
