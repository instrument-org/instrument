import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFileJournal,
  findInTrash,
  identityOf,
  JOURNAL_LIMIT,
  type NewJournalEntry,
  ONLY_BY_ID_LIMIT,
  undoEntry,
  undoneActions,
  UndoRefusedError,
} from "./file-journal";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "file-journal-"));
});
afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

const at = (name: string) => path.join(dir, name);
const listed = async () => (await fs.readdir(dir)).sort();
async function identity(name: string) {
  const found = await identityOf(at(name));
  if (!found) throw new Error(`${name} is not there`);
  return found;
}
/** A trash that moves things into a folder beside them, as the real one keeps the inode. */
async function moveToTrash(thing: string) {
  await fs.mkdir(at(".trash"), { recursive: true });
  await fs.rename(thing, at(`.trash/${path.basename(thing)} 12.00.00`));
}
const trash = vi.fn(moveToTrash);

async function undo(entry: NewJournalEntry) {
  return undoEntry({ ...entry, at: 0, id: "entry" }, { trash });
}

describe("undoing a rename", () => {
  it("puts the old name back", async () => {
    await fs.writeFile(at("plans.txt"), "kept");
    const entry = {
      from: at("notes.txt"),
      identity: await identity("plans.txt"),
      kind: "rename" as const,
      to: at("plans.txt"),
    };

    expect(await undo(entry)).toEqual({
      already: false,
      path: at("notes.txt"),
    });
    expect(await listed()).toEqual(["notes.txt"]);
    expect(await fs.readFile(at("notes.txt"), "utf8")).toBe("kept");
  });

  it("refuses when something has taken the old name since", async () => {
    await fs.writeFile(at("plans.txt"), "renamed");
    await fs.writeFile(at("notes.txt"), "someone else's");
    const entry = {
      from: at("notes.txt"),
      identity: await identity("plans.txt"),
      kind: "rename" as const,
      to: at("plans.txt"),
    };

    await expect(undo(entry)).rejects.toThrow(UndoRefusedError);
    await expect(undo(entry)).rejects.toMatchObject({ permanent: false });
    expect(await fs.readFile(at("notes.txt"), "utf8")).toBe("someone else's");
    expect(await fs.readFile(at("plans.txt"), "utf8")).toBe("renamed");
  });

  it("refuses when the renamed thing has been replaced since", async () => {
    await fs.writeFile(at("plans.txt"), "renamed");
    const before = await identity("plans.txt");
    // Moved away rather than deleted, so the new file cannot be handed the
    // inode the old one freed, which Linux filesystems do at once.
    const movedAway = `${dir}-moved-away.txt`;
    await fs.rename(at("plans.txt"), movedAway);
    await fs.writeFile(at("plans.txt"), "a new file under the same name");

    await expect(
      undo({
        from: at("notes.txt"),
        identity: before,
        kind: "rename",
        to: at("plans.txt"),
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining("has been moved or replaced"),
      permanent: true,
    });
    expect(await listed()).toEqual(["plans.txt"]);
    await fs.rm(movedAway);
  });
});

describe("undoing what was made", () => {
  it("sends a duplicate to the Trash rather than deleting it", async () => {
    await fs.writeFile(at("notes copy.txt"), "copy");

    expect(
      await undo({
        identity: await identity("notes copy.txt"),
        kind: "duplicate",
        made: at("notes copy.txt"),
      }),
    ).toEqual({ already: false, path: null });
    expect(trash).toHaveBeenCalledWith(at("notes copy.txt"));
  });

  it("removes a new folder that is still empty", async () => {
    await fs.mkdir(at("untitled folder"));

    await undo({
      identity: await identity("untitled folder"),
      kind: "new-folder",
      made: at("untitled folder"),
    });
    expect(await listed()).toEqual([]);
  });

  it("keeps a new folder that has something in it now", async () => {
    await fs.mkdir(at("untitled folder"));
    await fs.writeFile(at("untitled folder/draft.txt"), "work");

    await expect(
      undo({
        identity: await identity("untitled folder"),
        kind: "new-folder",
        made: at("untitled folder"),
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining("has something in it now"),
      permanent: false,
    });
    expect(await fs.readFile(at("untitled folder/draft.txt"), "utf8")).toBe(
      "work",
    );
  });
});

// A drop or paste is taken back whole or not at all: every piece is checked
// first, and a rename that fails partway puts back the ones before it.
describe("undoing a drop or paste", () => {
  /** Renames as the undo does, failing once `fails` matches where to. */
  const renameFailing =
    (fails: (to: string) => boolean) => async (from: string, to: string) => {
      if (fails(to)) {
        throw new Error("EBUSY");
      }
      await fs.rename(from, to);
    };

  async function twoMoved() {
    await fs.mkdir(at("from"));
    await fs.mkdir(at("into"));
    await fs.writeFile(at("into/a.txt"), "a");
    await fs.writeFile(at("into/b.txt"), "b");
    return {
      kind: "move" as const,
      made: [],
      moved: [
        {
          from: at("from/a.txt"),
          identity: await identity("into/a.txt"),
          to: at("into/a.txt"),
        },
        {
          from: at("from/b.txt"),
          identity: await identity("into/b.txt"),
          to: at("into/b.txt"),
        },
      ],
    };
  }

  it("puts everything back as it was when a step fails partway", async () => {
    const entry = await twoMoved();

    await expect(
      undoEntry(
        { ...entry, at: 0, id: "entry" },
        { rename: renameFailing((to) => to === at("from/b.txt")), trash },
      ),
    ).rejects.toMatchObject({
      message:
        "Undo stopped partway, so everything was put back as it was: EBUSY",
      permanent: false,
    });
    expect(await fs.readdir(at("into"))).toEqual(["a.txt", "b.txt"]);
    expect(await fs.readdir(at("from"))).toEqual([]);
  });

  it("names what it could not put back, and keeps its set-aside copy on record", async () => {
    await fs.writeFile(at("copy.txt"), "copy");
    await fs.writeFile(at("copy 2.txt"), "copy");
    const added: string[] = [];
    const removed: string[] = [];
    let renames = 0;

    await expect(
      undoEntry(
        {
          at: 0,
          id: "entry",
          kind: "copy",
          made: [
            { identity: await identity("copy.txt"), path: at("copy.txt") },
            { identity: await identity("copy 2.txt"), path: at("copy 2.txt") },
          ],
        },
        {
          leftovers: {
            add: (leftover) => added.push(leftover.path),
            remove: (leftover) => removed.push(leftover),
          },
          // The first copy is set aside; the second step and the way back fail.
          rename: async (from, to) => {
            renames += 1;
            if (renames > 1) {
              throw new Error("EIO");
            }
            await fs.rename(from, to);
          },
          trash,
        },
      ),
    ).rejects.toThrow(
      /Undo stopped partway, and “\.instrument-undone-.*-copy\.txt” couldn’t be put back: EIO/,
    );
    expect(trash).not.toHaveBeenCalled();
    // The stuck copy stays recorded for the next launch; the one never set aside does not.
    expect(removed).toEqual([added[1]]);
  });

  it.each([
    [
      "a copy changed since",
      async () => {
        await fs.writeFile(at("copy.txt"), "copy");
        await fs.writeFile(at("kept.txt"), "kept");
        const entry = {
          kind: "copy" as const,
          made: [
            { identity: await identity("kept.txt"), path: at("kept.txt") },
            { identity: await identity("copy.txt"), path: at("copy.txt") },
          ],
        };
        // Made beside it and moved over it, so the new file never takes
        // the freed inode, as ext4 hands it straight back.
        await fs.writeFile(at("copy.txt.new"), "the person's own now");
        await fs.rename(at("copy.txt.new"), at("copy.txt"));
        return entry;
      },
      "“copy.txt” has been moved or replaced since it was copied.",
      true,
    ],
    [
      "a moved item's old place taken since",
      async () => {
        const entry = await twoMoved();
        await fs.writeFile(at("from/b.txt"), "new");
        return entry;
      },
      "Something named “b.txt” is already there.",
      false,
    ],
  ])("touches nothing when %s", async (_, make, message, permanent) => {
    const entry = await make();
    const before = await fs.readdir(dir, { recursive: true });

    await expect(
      undoEntry({ ...entry, at: 0, id: "entry" }, { trash }),
    ).rejects.toMatchObject({ message, permanent });
    expect(await fs.readdir(dir, { recursive: true })).toEqual(before);
    expect(trash).not.toHaveBeenCalled();
  });
});

describe("undoing a move to the Trash", () => {
  it("finds what was trashed by its identity and puts it back", async () => {
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await moveToTrash(at("notes.txt"));

    const trashed = await findInTrash(before, {
      folders: Promise.resolve([at(".trash")]),
      from: at("notes.txt"),
      platform: "darwin",
    });
    expect(trashed).toBe(at(".trash/notes.txt 12.00.00"));

    await undo({
      from: at("notes.txt"),
      identity: before,
      kind: "trash",
      trashed,
    });
    expect(await fs.readFile(at("notes.txt"), "utf8")).toBe("trashed");
  });

  it.each([
    [
      "darwin",
      "Instrument couldn't find “notes.txt” in the Trash. You can put it back from there in Finder.",
    ],
    [
      "win32",
      "Instrument couldn't find “notes.txt” in the Recycle Bin. You can put it back from there in File Explorer.",
    ],
    [
      "linux",
      "Instrument couldn't find “notes.txt” in the Trash. You can put it back from there in your file manager.",
    ],
  ] as const)(
    "on %s says where to look when the Trash could not be read",
    async (platform, reason) => {
      await expect(
        undoEntry(
          {
            at: 0,
            from: at("notes.txt"),
            id: "entry",
            identity: { dev: 1, ino: "1" },
            kind: "trash",
            trashed: null,
          },
          { platform, trash },
        ),
      ).rejects.toThrow(reason);
    },
  );

  it("takes one put back by hand as already undone", async () => {
    await fs.writeFile(at("notes.txt"), "put back by hand");

    expect(
      await undo({
        from: at("notes.txt"),
        identity: await identity("notes.txt"),
        kind: "trash",
        trashed: at(".trash/notes.txt 12.00.00"),
      }),
    ).toEqual({ already: true, path: at("notes.txt") });
    expect(await fs.readFile(at("notes.txt"), "utf8")).toBe("put back by hand");
  });

  // A refusal nothing will lift lets the journal drop the entry once it has
  // said why; one the person can clear keeps it to try again.
  it.each([
    [
      "the Trash could not be read",
      true,
      async () => ({ from: at("notes.txt"), trashed: null }),
    ],
    [
      "it has left the Trash",
      true,
      async () => {
        await fs.rm(at(".trash/notes.txt 12.00.00"));
        return {
          from: at("notes.txt"),
          trashed: at(".trash/notes.txt 12.00.00"),
        };
      },
    ],
    [
      "the folder it was in is gone",
      true,
      async () => ({
        from: at("gone/notes.txt"),
        trashed: at(".trash/notes.txt 12.00.00"),
      }),
    ],
    [
      "something has taken its name",
      false,
      async () => {
        await fs.writeFile(at("notes.txt"), "someone else's");
        return {
          from: at("notes.txt"),
          trashed: at(".trash/notes.txt 12.00.00"),
        };
      },
    ],
  ])("refuses when %s, for good: %s", async (_case, permanent, place) => {
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await moveToTrash(at("notes.txt"));

    await expect(
      undo({ ...(await place()), identity: before, kind: "trash" }),
    ).rejects.toMatchObject({ permanent });
  });

  // Anything still in the Trash after a refusal is said to be there, so the
  // person knows where to get it back by hand.
  it.each([
    [
      "the folder it was in is gone",
      "gone/notes.txt",
      "The folder “notes.txt” was in is gone. It’s still in the Trash.",
    ],
    [
      "something has taken its name",
      "notes.txt",
      "Something named “notes.txt” is already there. It’s still in the Trash.",
    ],
  ])("says it is still in the Trash when %s", async (_case, from, reason) => {
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await moveToTrash(at("notes.txt"));
    await fs.writeFile(at("notes.txt"), "someone else's");

    await expect(
      undoEntry(
        {
          at: 0,
          from: at(from),
          id: "entry",
          identity: before,
          kind: "trash",
          trashed: at(".trash/notes.txt 12.00.00"),
        },
        { platform: "darwin", trash },
      ),
    ).rejects.toThrow(reason);
  });

  it("names the Recycle Bin on Windows when what was trashed has left it", async () => {
    await expect(
      undoEntry(
        {
          at: 0,
          from: at("notes.txt"),
          id: "entry",
          identity: { dev: 1, ino: "1" },
          kind: "trash",
          trashed: at("$RABC123.txt"),
        },
        { platform: "win32", trash },
      ),
    ).rejects.toThrow("“notes.txt” is no longer in the Recycle Bin.");
  });

  it("finds nothing in a Trash it cannot read", async () => {
    expect(
      await findInTrash(
        { dev: 1, ino: "1" },
        {
          folders: Promise.resolve([at("missing")]),
          from: at("notes.txt"),
          platform: "darwin",
        },
      ),
    ).toBeNull();
  });

  it("looks in the home folder's Trash first at what is named like it", async () => {
    await fs.mkdir(at("home/.Trash"), { recursive: true });
    for (const name of ["agenda.txt", "zebra.txt"]) {
      await fs.writeFile(at(`home/.Trash/${name}`), "someone else's");
    }
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await fs.rename(at("notes.txt"), at("home/.Trash/notes 12.00.00.txt"));
    const stat = vi.fn(identityOf);

    expect(
      await findInTrash(before, {
        from: at("notes.txt"),
        home: at("home"),
        platform: "darwin",
        stat,
        uid: 501,
      }),
    ).toBe(at("home/.Trash/notes 12.00.00.txt"));
    // The home folder, for its disk, then the one item named like it.
    expect(stat.mock.calls).toEqual([
      [at("home")],
      [at("home/.Trash/notes 12.00.00.txt")],
    ]);
  });

  it("looks in iCloud Drive's own Trash", async () => {
    const icloudTrash = "home/Library/Mobile Documents/.Trash";
    await fs.mkdir(at(icloudTrash), { recursive: true });
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await fs.rename(at("notes.txt"), at(`${icloudTrash}/notes.txt`));

    expect(
      await findInTrash(before, {
        from: at("notes.txt"),
        home: at("home"),
        platform: "darwin",
        uid: 501,
      }),
    ).toBe(at(`${icloudTrash}/notes.txt`));
  });
});

describe("what an undo did, as History keeps it", () => {
  const same = { dev: 1, ino: "1" };

  it("moves what a drop moved back to each folder it came from, and trashes what it copied", () => {
    expect(
      undoneActions(
        {
          at: 0,
          id: "entry",
          kind: "move",
          made: [{ identity: same, path: at("Backup/Archive/c.pdf") }],
          moved: [
            {
              from: at("Downloads/a.pdf"),
              identity: same,
              to: at("Archive/a.pdf"),
            },
            {
              from: at("Desktop/b.pdf"),
              identity: same,
              to: at("Archive/b.pdf"),
            },
            {
              from: at("Downloads/d.pdf"),
              identity: same,
              to: at("Archive/d.pdf"),
            },
          ],
        },
        { already: false, path: at("Downloads/a.pdf") },
      ),
    ).toEqual([
      {
        from: at("Archive"),
        kind: "move",
        names: ["a.pdf", "d.pdf"],
        to: at("Downloads"),
      },
      {
        from: at("Archive"),
        kind: "move",
        names: ["b.pdf"],
        to: at("Desktop"),
      },
      { kind: "trash", paths: [at("Backup/Archive/c.pdf")] },
    ]);
  });

  it("puts back what went to the Trash", () => {
    expect(
      undoneActions(
        {
          at: 0,
          from: at("Downloads/a.pdf"),
          id: "entry",
          identity: same,
          kind: "trash",
          trashed: null,
        },
        { already: false, path: at("Downloads/a.pdf") },
      ),
    ).toEqual([{ kind: "put-back", paths: [at("Downloads/a.pdf")] }]);
  });

  it("records nothing for what was already back, and no Trash for a copy the Trash refused", async () => {
    await fs.writeFile(at("a.pdf"), "");
    await fs.writeFile(at("b.pdf"), "");
    const entry = {
      at: 0,
      id: "entry",
      kind: "copy" as const,
      made: [
        { identity: await identity("a.pdf"), path: at("a.pdf") },
        { identity: await identity("b.pdf"), path: at("b.pdf") },
      ],
    };
    const undone = await undoEntry(entry, {
      trash: async (aside) => {
        if (aside.endsWith("b.pdf")) {
          throw new Error("The Trash is not available");
        }
      },
    });
    expect(undoneActions(entry, undone)).toEqual([
      { kind: "trash", paths: [at("a.pdf")] },
    ]);
    expect(
      undoneActions(
        {
          at: 0,
          from: at("Downloads/a.pdf"),
          id: "entry",
          identity: same,
          kind: "trash",
          trashed: null,
        },
        { already: true, path: at("Downloads/a.pdf") },
      ),
    ).toEqual([]);
  });
});

describe("an identity", () => {
  it("keeps an inode whole, as its digits", async () => {
    await fs.writeFile(at("notes.txt"), "");
    const { ino } = await fs.lstat(at("notes.txt"), { bigint: true });

    expect((await identity("notes.txt")).ino).toBe(String(ino));
  });
});

describe("undoing a move to the freedesktop Trash", () => {
  /** What `gio trash` does: the file into `files/`, where it came from into `info/`. */
  async function gioTrash(name: string) {
    await fs.mkdir(at("data/Trash/files"), { recursive: true });
    await fs.mkdir(at("data/Trash/info"), { recursive: true });
    await fs.rename(at(name), at(`data/Trash/files/${name}`));
    await fs.writeFile(
      at(`data/Trash/info/${name}.trashinfo`),
      `[Trash Info]\nPath=${encodeURI(at(name))}\nDeletionDate=2026-10-13T09:20:26\n`,
    );
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("finds it in the home Trash and puts it back without its record", async () => {
    vi.stubEnv("XDG_DATA_HOME", at("data"));
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await gioTrash("notes.txt");

    const trashed = await findInTrash(before, {
      from: at("notes.txt"),
      platform: "linux",
    });
    expect(trashed).toBe(at("data/Trash/files/notes.txt"));

    await undoEntry(
      {
        at: 0,
        from: at("notes.txt"),
        id: "entry",
        identity: before,
        kind: "trash",
        trashed,
      },
      { platform: "linux", trash },
    );
    expect(await fs.readFile(at("notes.txt"), "utf8")).toBe("trashed");
    expect(await fs.readdir(at("data/Trash/info"))).toEqual([]);
  });

  it("looks only at the items whose record says they came from there", async () => {
    await fs.writeFile(at("agenda.txt"), "someone else's");
    await gioTrash("agenda.txt");
    await fs.writeFile(at("notes.txt"), "trashed");
    const before = await identity("notes.txt");
    await gioTrash("notes.txt");
    const stat = vi.fn(identityOf);

    expect(
      await findInTrash(before, {
        folders: Promise.resolve([at("data/Trash/files")]),
        from: at("notes.txt"),
        platform: "linux",
        stat,
      }),
    ).toBe(at("data/Trash/files/notes.txt"));
    expect(stat.mock.calls).toEqual([[at("data/Trash/files/notes.txt")]]);
  });

  it("finds it in the Trash at the top of another disk, by the path kept from there", async () => {
    vi.stubEnv("XDG_DATA_HOME", "");
    const disk = at("disk");
    // Everything under `disk` reads as a second disk.
    const stat = async (place: string) => {
      const found = await identityOf(place);
      return found && (place === disk || place.startsWith(`${disk}${path.sep}`))
        ? { ...found, dev: 2 }
        : found;
    };
    await fs.mkdir(at("disk/.Trash-1000/files"), { recursive: true });
    await fs.mkdir(at("disk/.Trash-1000/info"), { recursive: true });
    await fs.writeFile(at("disk/notes.txt"), "trashed");
    const before = await stat(at("disk/notes.txt"));
    if (!before) throw new Error("notes.txt is not there");
    await fs.rename(
      at("disk/notes.txt"),
      at("disk/.Trash-1000/files/notes.txt"),
    );
    await fs.writeFile(
      at("disk/.Trash-1000/info/notes.txt.trashinfo"),
      "[Trash Info]\nPath=notes.txt\nDeletionDate=2026-10-13T09:20:26\n",
    );

    expect(
      await findInTrash(before, {
        from: at("disk/notes.txt"),
        home: at("home"),
        platform: "linux",
        stat,
        uid: 1000,
      }),
    ).toBe(at("disk/.Trash-1000/files/notes.txt"));
  });
});

describe("undoing a move to the Recycle Bin", () => {
  /**
   * A `$I` record as Windows 10 and later write it: when the item was
   * deleted, in 100-nanosecond ticks since 1601, and where it came from, in
   * UTF-16.
   */
  function recycleRecord(from: string, deletedAt = 134_049_000_000_000_000n) {
    const original = Buffer.from(`${from}\0`, "utf16le");
    const header = Buffer.alloc(28);
    header.writeBigUInt64LE(2n, 0);
    header.writeBigUInt64LE(deletedAt, 16);
    header.writeUInt32LE(original.length / 2, 24);
    return Buffer.concat([header, original]);
  }

  /** What the shell does: the item renamed to `$R…` in the bin, its record beside it as `$I…`. */
  async function recycle(name: string, recordedFrom = at(name)) {
    await fs.mkdir(at("bin/S-1-5-21-1001"), { recursive: true });
    await fs.rename(at(name), at("bin/S-1-5-21-1001/$RYSLFOO.txt"));
    await fs.writeFile(
      at("bin/S-1-5-21-1001/$IYSLFOO.txt"),
      recycleRecord(recordedFrom),
    );
  }

  const bins = () =>
    Promise.resolve([at("bin/S-1-5-18"), at("bin/S-1-5-21-1001")]);

  it("finds it by identity and record, and puts it back without the record", async () => {
    await fs.writeFile(at("notes.txt"), "recycled");
    const before = await identity("notes.txt");
    await recycle("notes.txt");

    const trashed = await findInTrash(before, {
      folders: bins(),
      from: at("notes.txt"),
      platform: "win32",
    });
    expect(trashed).toBe(at("bin/S-1-5-21-1001/$RYSLFOO.txt"));

    await undoEntry(
      {
        at: 0,
        from: at("notes.txt"),
        id: "entry",
        identity: before,
        kind: "trash",
        trashed,
      },
      { platform: "win32", trash },
    );
    expect(await fs.readFile(at("notes.txt"), "utf8")).toBe("recycled");
    expect(await fs.readdir(at("bin/S-1-5-21-1001"))).toEqual([]);
  });

  it("passes over an item whose record says it came from somewhere else", async () => {
    // Node reads an NTFS file id as a rounded number, so two files can share
    // an identity; the record is what tells them apart.
    await fs.writeFile(at("notes.txt"), "someone else's");
    const before = await identity("notes.txt");
    await recycle("notes.txt", at("other.txt"));

    expect(
      await findInTrash(before, {
        folders: bins(),
        from: at("notes.txt"),
        platform: "win32",
      }),
    ).toBeNull();
  });

  // Two items that share an identity and came from the same place, as two
  // files Node read the same rounded NTFS id for and both deleted from one
  // path did. A hard link shares an identity for real. Either name can be
  // the one listed first, so both orders are tried.
  it.each([
    ["$RAAAAAA.txt", "$RZZZZZZ.txt"],
    ["$RZZZZZZ.txt", "$RAAAAAA.txt"],
  ])(
    "puts back the newest of several from the same place, %s before %s",
    async (older, newer) => {
      const account = at("bin/S-1-5-21-1001");
      await fs.mkdir(account, { recursive: true });
      await fs.writeFile(at("notes.txt"), "recycled");
      const before = await identity("notes.txt");
      await fs.link(at("notes.txt"), path.join(account, older));
      await fs.rename(at("notes.txt"), path.join(account, newer));
      await fs.writeFile(
        path.join(account, `$I${older.slice(2)}`),
        recycleRecord(at("notes.txt"), 134_049_000_000_000_000n),
      );
      await fs.writeFile(
        path.join(account, `$I${newer.slice(2)}`),
        recycleRecord(at("notes.txt"), 134_049_000_100_000_000n),
      );

      expect(
        await findInTrash(before, {
          folders: bins(),
          from: at("notes.txt"),
          platform: "win32",
        }),
      ).toBe(path.join(account, newer));
    },
  );

  it("refuses an item whose record no longer says it came from there", async () => {
    await fs.writeFile(at("notes.txt"), "someone else's");
    const before = await identity("notes.txt");
    await recycle("notes.txt", at("other.txt"));

    await expect(
      undoEntry(
        {
          at: 0,
          from: at("notes.txt"),
          id: "entry",
          identity: before,
          kind: "trash",
          trashed: at("bin/S-1-5-21-1001/$RYSLFOO.txt"),
        },
        { platform: "win32", trash },
      ),
    ).rejects.toThrow("“notes.txt” is no longer in the Recycle Bin.");
    expect(await listed()).toEqual(["bin"]);
  });
});

describe("the journal", () => {
  it("keeps the newest entries, newest last", () => {
    let id = 0;
    const journal = createFileJournal({
      makeId: () => String((id += 1)),
      now: () => id,
    });

    for (let n = 0; n < JOURNAL_LIMIT + 5; n += 1) {
      journal.record({
        identity: { dev: 1, ino: String(n) },
        kind: "new-folder",
        made: `/folder ${n}`,
      });
    }
    expect(journal.entries()).toHaveLength(JOURNAL_LIMIT);
    expect(journal.latest()).toMatchObject({
      made: `/folder ${JOURNAL_LIMIT + 4}`,
    });

    // An older entry is found by its id, as a toast's Undo asks for one.
    const older = journal.entries()[0];
    expect(journal.byId(older?.id ?? "")).toBe(older);

    journal.remove(journal.latest()?.id ?? "");
    expect(journal.latest()).toMatchObject({
      made: `/folder ${JOURNAL_LIMIT + 3}`,
    });
  });

  it("keeps what only an id reaches off the ⌘Z stack", () => {
    let id = 0;
    const journal = createFileJournal({ makeId: () => String((id += 1)) });
    const folder = journal.record({
      identity: { dev: 1, ino: "1" },
      kind: "new-folder",
      made: "/folder",
    });
    const memory = journal.record(
      {
        from: "/Memory/coffee.md",
        identity: { dev: 1, ino: "2" },
        kind: "trash",
        trashed: "/.Trash/coffee.md",
      },
      { onlyById: true },
    );

    expect(journal.latest()).toBe(folder);
    expect(journal.byId(memory.id)).toBe(memory);
    journal.remove(memory.id);
    expect(journal.byId(memory.id)).toBeNull();
  });

  it("keeps every entry of a batch only ids reach, past the ⌘Z stack's limit", () => {
    let id = 0;
    const journal = createFileJournal({ makeId: () => String((id += 1)) });
    const recordMemory = (n: number) =>
      journal.record(
        {
          from: `/Memory/${n}.md`,
          identity: { dev: 1, ino: String(n) },
          kind: "trash",
          trashed: `/.Trash/${n}.md`,
        },
        { onlyById: true },
      );

    // A Delete of 120 memories: its Undo puts back each by its id.
    const batch = Array.from({ length: JOURNAL_LIMIT + 20 }, (_, n) =>
      recordMemory(n),
    );
    expect(batch.every((entry) => journal.byId(entry.id) === entry)).toBe(true);

    // Still bounded: past its own limit the oldest goes.
    for (let n = batch.length; n < ONLY_BY_ID_LIMIT + 1; n += 1) {
      recordMemory(n);
    }
    expect(journal.byId(batch[0]?.id ?? "")).toBeNull();
    expect(journal.byId(batch[1]?.id ?? "")).toBe(batch[1]);
  });
});
