import { ackBatch } from "@/shared/op-batch";
import {
  applyBookmarkOps,
  type BookmarkOpBatch,
  type Bookmarks,
  type BookmarksSnapshot,
  inOrder,
  OTHER_ROOT,
} from "@/shared/bookmarks";
import {
  type SyncedOp,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import { isEqual, omit } from "radashi";
import { z } from "zod";

/**
 * The bookmarks while the app runs, over the workspace's `bookmarks` synced
 * store: a key per bookmark, `bookmark/<id>`, and per folder,
 * `folder/<id>`, whose value is the rest of it. Two devices changing
 * different members never touch the same key, and the newest change to one
 * member wins. A window's batch of ops is applied to the bookmarks as they
 * are, and what changed is written as sets and deletes.
 *
 * A build from before folders reads only `bookmark/` keys and passes over a
 * value's `folder`, so it shows every bookmark on the bar and no folder; a
 * build from before roots passes over `root`, so it shows All Bookmarks'
 * folders and loose bookmarks on the bar.
 */

const PREFIX = { bookmark: "bookmark/", folder: "folder/" } as const;

/** The root a member is kept in: All Bookmarks, or the bar for none or anything else. */
const RootSchema = z.literal(OTHER_ROOT).optional().catch(undefined);

/**
 * A bookmark's value. `url` is any address, the app's own included, and
 * `folder` the folder it is filed in, where one that is not a name reads as
 * none. A key this build does not read is written back as it was found
 * (`unreadOf`), so a later build's fields outlive a change made here.
 */
const BookmarkValueSchema = z.object({
  folder: z.string().min(1).optional().catch(undefined),
  order: z.number(),
  root: RootSchema,
  title: z.string(),
  url: z.string().min(1),
});

/**
 * A folder's value, read and written back as a bookmark's is, `folder` the
 * folder it is in. A build that reads no folder's `folder` shows one in a
 * folder loose in the `root` written beside it.
 */
const FolderValueSchema = z.object({
  folder: z.string().min(1).optional().catch(undefined),
  order: z.number(),
  root: RootSchema,
  title: z.string(),
});

export function createBookmarkStore({
  onChange,
  store,
}: {
  /** Told of every change, made here or arriving from another device. */
  onChange: (snapshot: BookmarksSnapshot) => void;
  store: SyncedStore;
}) {
  const acks: Record<string, number> = {};
  /** Changes the store is making for a batch, told with the batch's ack instead. */
  let applying = 0;
  /** The batch being applied, which the next waits for. */
  let queue: Promise<void> = Promise.resolve();

  const read = (): Bookmarks => ({
    bookmarks: inOrder(
      [...store.entries(PREFIX.bookmark)].flatMap(([key, value]) => {
        const parsed = BookmarkValueSchema.safeParse(value);
        if (!parsed.success) {
          return [];
        }
        const { folder, order, root, title, url } = parsed.data;
        return [
          {
            id: key.slice(PREFIX.bookmark.length),
            order,
            title,
            url,
            ...(folder === undefined ? {} : { folder }),
            ...(root === undefined ? {} : { root }),
          },
        ];
      }),
    ),
    folders: inOrder(
      [...store.entries(PREFIX.folder)].flatMap(([key, value]) => {
        const parsed = FolderValueSchema.safeParse(value);
        if (!parsed.success) {
          return [];
        }
        const { folder, order, root, title } = parsed.data;
        return [
          {
            id: key.slice(PREFIX.folder.length),
            order,
            title,
            ...(folder === undefined ? {} : { folder }),
            ...(root === undefined ? {} : { root }),
          },
        ];
      }),
    ),
  });

  const snapshot = (): BookmarksSnapshot => ({
    acks: { ...acks },
    ...read(),
  });

  const stop = store.subscribe(() => {
    if (applying === 0) {
      onChange(snapshot());
    }
  });

  return {
    /**
     * Applies a window's batch, or several in order as one change, and writes
     * what it changed, answering once it is on disk; every window then hears
     * the bookmarks with the batches acked.
     */
    apply: (...batches: BookmarkOpBatch[]): Promise<void> =>
      inTurn(() => applyNow(batches)),
    /**
     * Applies the batch `make` works out from the bookmarks as they are once
     * every change before it is written, so none of those is written over
     * from an older read. Nothing is written where it answers none.
     */
    applyMade: (
      make: (now: Bookmarks) => BookmarkOpBatch | undefined,
    ): Promise<void> =>
      inTurn(async () => {
        const batch = make(read());
        if (batch) {
          await applyNow([batch]);
        }
      }),
    /** When a bookmark or folder last changed, on any device, in ms; undefined for one never kept. */
    changedAt: (id: string): number | undefined =>
      (
        store.changedAt(`${PREFIX.bookmark}${id}`) ??
        store.changedAt(`${PREFIX.folder}${id}`)
      )?.getTime(),
    close: stop,
    snapshot,
  };

  // One change at a time: each is applied to what the one before wrote, so
  // two sent together never both build on the same read.
  function inTurn(change: () => Promise<void>): Promise<void> {
    const applied = queue.then(change);
    queue = applied.catch(() => undefined);
    return applied;
  }

  async function applyNow(batches: readonly BookmarkOpBatch[]): Promise<void> {
    if (batches.length === 0) {
      return;
    }
    const before = read();
    const after = applyBookmarkOps(
      before,
      batches.flatMap(({ ops }) => ops),
    );
    const ops = [
      ...changesBetween(store, "bookmark", before.bookmarks, after.bookmarks),
      ...changesBetween(store, "folder", before.folders, after.folders),
    ];
    applying += 1;
    try {
      await store.apply(ops);
    } finally {
      applying -= 1;
      for (const batch of batches) {
        ackBatch(acks, batch);
      }
      onChange(snapshot());
    }
  }
}

/**
 * The sets and deletes of one kind of member that make `before` into `after`. A
 * member's value is written over the one stored, so a key this build does
 * not read stays as it was found.
 */
function changesBetween<T extends { id: string }>(
  store: SyncedStore,
  kind: keyof typeof PREFIX,
  before: readonly T[],
  after: readonly T[],
): SyncedOp[] {
  const was = new Map(before.map((member) => [member.id, member]));
  const ops: SyncedOp[] = [];
  for (const member of after) {
    if (!isEqual(was.get(member.id), member)) {
      const key = `${PREFIX[kind]}${member.id}`;
      ops.push({
        key,
        t: "set",
        value: { ...unreadOf(kind, store.get(key)), ...omit(member, ["id"]) },
      });
    }
    was.delete(member.id);
  }
  for (const id of was.keys()) {
    ops.push({ key: `${PREFIX[kind]}${id}`, t: "del" });
  }
  return ops;
}

/** The fields this build reads off each kind of member, which it writes whole; it keeps the rest as found. */
const READ_FIELDS = {
  bookmark: new Set(["folder", "order", "root", "title", "url"]),
  folder: new Set(["folder", "order", "root", "title"]),
};

/** What a stored value has that this build does not read: a later build's own fields. */
function unreadOf(
  kind: keyof typeof PREFIX,
  value: unknown,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(([field]) => !READ_FIELDS[kind].has(field)),
  );
}
