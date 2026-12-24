import { randomUUID } from "node:crypto";

import { mergeGenerators } from "@instrument-org/shared/merge-generators";
import { awakeMsSince, awakeNow } from "@instrument-org/shared/process-holds";
import { isEqual, unique } from "radashi";

import { collapsed, everyOne } from "../../rpc/live-read";
import { type ChatId } from "../../schemas/chat-id";
import { appListChanges } from "../host-events";
import { type RecordChanged, recordChanges } from "../record-changes";
import { resolveChat } from "../record-folders";
import {
  type ChatListEvent,
  foldChatList,
  type HeldChatList,
  listedBefore,
  type ListedAt,
} from "./chat-list-events";
import { chatListRereads, type RereadCause } from "./chat-list-rereads";
import { listChatIds } from "./chat-records";
import { type Chat, knownAppSlugs, listedChats } from "./chats";
import { limitEndsAt, takeLiftedChats } from "./usage-limit-lifts";

/**
 * How often a chat's row is read again for changes only in memory: a reply
 * streaming in publishes every 100 ms, and the row shows of it only the step
 * it is on.
 */
const LIVE_READ_MS = 500;

/**
 * The longest wait for a usage limit to end before looking again: a timer
 * counts only while the computer is awake, so one that slept past the end
 * catches up within this, and it is well under `setTimeout`'s 24.8-day most.
 */
const LONGEST_LIMIT_WAIT_MS = 60 * 60 * 1000;

/**
 * The longest a read of rows waits on any one chat before going out without
 * it. A file kept by name only in a synced folder reads once it has come
 * down, which can be never while the sync engine is stuck, so a chat still
 * being read past this shows up (or moves) when its read ends.
 */
const ROW_READ_MS = 2000;

/** The chat each change is to. */
function chatsMoved(changes: RecordChanged[]): ChatId[] {
  return unique(
    changes.flatMap((change) => {
      const chat =
        change.kind === "removed" ? change.id : resolveChat(change.id);
      return chat === undefined ? [] : [chat];
    }),
  );
}

function sameSlugs(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((slug) => b.has(slug));
}

/**
 * The chats, oldest first, as a snapshot of every row and then a patch for
 * every burst of changes that moved a row: the rows it changed and the ids
 * of the chats gone. Each change to a record moves the row of the chat it is
 * or is in, and only those rows are read again, a change only to a running
 * turn's memory at most once per chat per `LIVE_READ_MS`: a row is made from
 * nothing but its chat's records and its tasks', so whatever a row comes to
 * show is heard without a list of what to listen for. The one other thing a
 * row shows is which of the apps it names the workspace has, kept here and
 * read again on each change to the apps folder or an app; a change that adds
 * or takes away an app reads every row, and one that leaves the same apps
 * (an edit to an app's guide, a stray file) reads none. A chat the index
 * lists that no change named (made behind its back) is read when the next
 * change lands, and one it no longer lists goes. Subscribed before the first
 * read, so nothing lands unheard between the two. A row read again the same
 * as it was is not sent. A request that changes a row reads it again once
 * it has written (`refreshChatRow`) and answers with the `rev` the row
 * stands at, changed or not, which is what a window waits for before it
 * takes back what it painted.
 *
 * One reading of the list serves every follower in the process (each
 * window's `chats.live.rows`, and the phone's `chat-list.json`), so a moved
 * row is read once however many follow it. Each reading has an `epoch` of
 * its own and counts its patches in `rev`. A follower is sent a snapshot of
 * the rows as they stand first, once the first read is in (or
 * `ROW_READ_MS` has passed, the chats still being read coming as patches
 * when their reads end, the last such patch sent even when it moved no
 * row), and then each patch; one still busy with a patch when the next
 * comes is sent a snapshot of where the list stands once it is ready,
 * rather than a queue of patches.
 * The reading starts with its first follower and stops with its last, so
 * nothing is read, watched or kept while no one follows it; the phone's
 * file follows it for as long as the app runs, and a workspace that starts
 * for its first minute (`readChatListAhead`).
 */
export async function* liveChatRows(
  signal: AbortSignal | undefined,
): AsyncGenerator<ChatListEvent<Chat>> {
  for await (const { event } of followChatRows(signal)) {
    yield event;
  }
}

/**
 * Each event `liveChatRows` sends, with whether every chat listed has been
 * read once it is taken in: not while a read past `ROW_READ_MS` has not
 * ended, which may leave a chat out or show it as it was.
 */
async function* followChatRows(
  signal: AbortSignal | undefined,
): AsyncGenerator<{ allRead: boolean; event: ChatListEvent<Chat> }> {
  if (signal?.aborted) {
    return;
  }
  const current = (reading ??= startReading());
  const follower: Follower = { owed: "snapshot" };
  current.followers.add(follower);
  const leave = () => {
    if (!current.followers.delete(follower)) {
      return;
    }
    follower.wake?.();
    if (current.followers.size === 0) {
      if (reading === current) {
        reading = undefined;
      }
      current.stop.abort();
    }
  };
  signal?.addEventListener("abort", leave, { once: true });
  try {
    while (true) {
      if (follower.failed) {
        throw follower.failed.error;
      }
      if (!current.followers.has(follower)) {
        return;
      }
      const owed = follower.owed;
      if (owed === "snapshot" && current.rev !== undefined) {
        delete follower.owed;
        yield {
          allRead: current.unread.size === 0,
          event: {
            epoch: current.epoch,
            kind: "snapshot",
            rev: current.rev,
            rows: [...current.rows.values()].sort((a, b) =>
              listedBefore(a.sessionId, b.sessionId),
            ),
          },
        };
        continue;
      }
      if (owed !== undefined && owed !== "snapshot") {
        delete follower.owed;
        yield { allRead: current.unread.size === 0, event: owed };
        continue;
      }
      await new Promise<void>((resolve) => {
        follower.wake = resolve;
      });
      delete follower.wake;
    }
  } finally {
    signal?.removeEventListener("abort", leave);
    leave();
  }
}

/** How long `readChatListAhead` keeps the list read for a first follower. */
const READ_AHEAD_MS = 60 * 1000;

/**
 * Starts reading the list before anyone follows it, and keeps it read for
 * `READ_AHEAD_MS`: as the workspace starts, when a window is about to ask
 * for it.
 */
export function readChatListAhead(): void {
  void (async () => {
    try {
      const rows = followChatRows(AbortSignal.timeout(READ_AHEAD_MS));
      while (!(await rows.next()).done) {
        // Each event is let go: a follower of its own starts from a snapshot.
      }
    } catch {
      // A read that fails fails the followers it has by then, and the next
      // one starts it again.
    }
  })();
}

/** The chats, oldest first, whole after every change: `liveChatRows` folded. */
export async function* liveChatList(
  signal: AbortSignal | undefined,
): AsyncGenerator<Chat[]> {
  for await (const { chats } of liveChatListAsRead(signal)) {
    yield chats;
  }
}

/**
 * The chats as `liveChatList` has them, each time with whether every chat
 * listed has been read: not while a read past `ROW_READ_MS` has not ended,
 * so a chat missing from them may yet come.
 */
export async function* liveChatListAsRead(
  signal: AbortSignal | undefined,
): AsyncGenerator<{ allRead: boolean; chats: Chat[] }> {
  let held: HeldChatList<Chat> | undefined;
  for await (const { allRead, event } of followChatRows(signal)) {
    held = foldChatList(held, event);
    if (!held) {
      throw new Error("The chat list skipped a change.");
    }
    yield { allRead, chats: held.rows };
  }
}

type ChatListPatch = Extract<ChatListEvent<Chat>, { kind: "patch" }>;

/**
 * One follower of the list: what it is owed next, a snapshot of where the
 * list stands or the one patch sent since its last.
 */
interface Follower {
  failed?: { error: unknown };
  owed?: "snapshot" | ChatListPatch;
  wake?: () => void;
}

/** The process's reading of the list, while anyone follows it. */
interface Reading {
  /** This reading's own, so a reader never takes another's revisions for its. */
  epoch: string;
  followers: Set<Follower>;
  /** How many patches it has sent; none until the first read is in. */
  rev?: number;
  /** Requests for a row read again, not yet answered. */
  refreshes: Refresh[];
  /** Each chat's row as last read. */
  rows: Map<ChatId, Chat>;
  stop: AbortController;
  /** Chats whose read went past `ROW_READ_MS` and has not yet gone out in a patch. */
  unread: Set<ChatId>;
  /** Wakes the reading for the requests in `refreshes`. */
  wakeRefreshes?: () => void;
}

/** A request for a chat's row read again, answered with where the list stands once it is. */
interface Refresh {
  done: (at: ListedAt | null) => void;
  id: ChatId;
  /** Whether the reading has taken it to read. */
  taken?: boolean;
}

let reading: Reading | undefined;

function startReading(): Reading {
  const current: Reading = {
    epoch: randomUUID(),
    followers: new Set(),
    refreshes: [],
    rows: new Map(),
    stop: new AbortController(),
    unread: new Set(),
  };
  void (async () => {
    try {
      await readChatList(current, (patch) => {
        for (const follower of current.followers) {
          follower.owed = follower.owed === undefined ? patch : "snapshot";
          follower.wake?.();
        }
      });
    } catch (error) {
      if (!current.stop.signal.aborted) {
        for (const follower of current.followers) {
          follower.failed = { error };
          follower.wake?.();
        }
      }
    } finally {
      // A reading that failed ends what it subscribed to, which waits on
      // this signal; one stopped by its last follower has it aborted already.
      current.stop.abort();
      if (reading === current) {
        reading = undefined;
      }
      // A reading that ended under its followers ends them too, and leaves
      // no list for a request to wait on.
      const left = [...current.followers];
      current.followers.clear();
      for (const follower of left) {
        follower.wake?.();
      }
      for (const refresh of current.refreshes.splice(0)) {
        refresh.done(null);
      }
    }
  })();
  return current;
}

/**
 * Reads the list into `current` for every follower at once, and hands each
 * patch to `send`: see `liveChatRows`.
 */
async function readChatList(
  current: Reading,
  send: (patch: ChatListPatch) => void,
): Promise<void> {
  const { signal } = current.stop;
  const { rows } = current;
  // A row shows a reply's first words as it streams, read at most once per
  // chat per `LIVE_READ_MS`.
  const records = recordChanges(signal, { live: true });
  const apps = collapsed(everyOne(appListChanges(signal)));
  const refreshes = refreshesOf(current);
  const held = heldReads(signal);
  const rereads = chatListRereads();
  const limitEnds = usageLimitEnds(current);
  const landed = landedReads(signal);
  /** Chats read at least once, whether or not they had a row to show. */
  const read = new Set<ChatId>();
  /**
   * Chats whose read went past `ROW_READ_MS` and has not ended, and whether
   * a change moved them meanwhile, which reads them again once it does.
   */
  const overdue = new Map<ChatId, { again: boolean }>();
  /** The apps the workspace has, as last read; filled in before the first read. */
  let knownApps = new Set<string>();
  /** When each chat's row was last read, by `performance.now()`. */
  const readAt = new Map<ChatId, number>();
  /**
   * Reads the rows of `ids`, waiting at most `ROW_READ_MS`: the chats read
   * by then, each with its row or none. The rest come through `landed` when
   * their reads end. A chat already overdue is not read again alongside.
   */
  const readRows = async (
    ids: ChatId[],
  ): Promise<Map<ChatId, Chat | undefined>> => {
    const asked = ids.filter((id) => {
      const out = overdue.get(id);
      if (out) {
        out.again = true;
      }
      return !out;
    });
    const done = new Map<ChatId, Chat | undefined>();
    if (asked.length === 0) {
      return done;
    }
    const listing = listedChats(asked, knownApps, (id, row) => {
      done.set(id, row);
    });
    let timer: NodeJS.Timeout | undefined;
    const ended = await new Promise<boolean>((resolve, reject) => {
      timer = setTimeout(() => resolve(false), ROW_READ_MS);
      listing.then(() => resolve(true), reject);
    }).finally(() => clearTimeout(timer));
    if (ended) {
      const fresh = await listing;
      return new Map(asked.map((id) => [id, fresh.get(id)]));
    }
    const pending = asked.filter((id) => !done.has(id));
    for (const id of pending) {
      overdue.set(id, { again: false });
      current.unread.add(id);
    }
    void listing.then(
      (fresh) =>
        landed.add(
          pending.map((id) => {
            const again = overdue.get(id)?.again ?? false;
            overdue.delete(id);
            return { again, id, row: fresh.get(id) };
          }),
        ),
      (error: unknown) => landed.fail(error),
    );
    return done;
  };
  /** Takes a chat's row as read, into what changed. */
  const take = (
    id: ChatId,
    row: Chat | undefined,
    changed: { removed: ChatId[]; upserts: Chat[] },
  ) => {
    read.add(id);
    const was = rows.get(id);
    if (row) {
      rows.set(id, row);
      if (!was || !isEqual(was, row)) {
        changed.upserts.push(row);
      }
    } else if (rows.delete(id)) {
      changed.removed.push(id);
    }
  };
  /**
   * Reads `ids` again and takes `gone` out, and says which rows that
   * changed: those of chats read within `ROW_READ_MS`, the rest coming
   * when their reads end.
   */
  const readAgain = async (
    ids: ChatId[],
    gone: ChatId[] = [],
  ): Promise<{ removed: ChatId[]; upserts: Chat[] }> => {
    const now = performance.now();
    for (const id of ids) {
      readAt.set(id, now);
      held.drop(id);
    }
    const done = await readRows(ids);
    const removed: ChatId[] = [];
    const upserts: Chat[] = [];
    const changed = { removed, upserts };
    for (const id of gone) {
      if (rows.delete(id)) {
        removed.push(id);
      }
    }
    for (const [id, row] of done) {
      take(id, row, changed);
    }
    // A reply that just finished may show a usage limit gone in chats
    // stopped at it, which nothing of theirs moved.
    const lifted = takeLiftedChats().filter(
      (id) => rows.has(id) && !ids.includes(id),
    );
    if (lifted.length > 0) {
      const more = await readAgain(lifted);
      upserts.push(...more.upserts);
      removed.push(...more.removed);
    }
    return { removed, upserts };
  };
  /**
   * The chats a burst moves to read now: every chat a write moved, and one
   * moved only in memory once `LIVE_READ_MS` has passed since its last read,
   * which is otherwise held until it has.
   */
  const movedNow = (changes: RecordChanged[]) => {
    const written = chatsMoved(changes.filter((change) => !change.live));
    const now = performance.now();
    return [
      ...written,
      ...chatsMoved(changes.filter((change) => change.live)).filter((id) => {
        if (written.includes(id)) {
          return false;
        }
        const wait = (readAt.get(id) ?? -Infinity) + LIVE_READ_MS - now;
        if (wait <= 0) {
          return true;
        }
        held.hold(id, wait);
        return false;
      }),
    ];
  };
  try {
    // Durations leave out the computer sleeping mid-read.
    const firstStarted = awakeNow();
    knownApps = await knownAppSlugs();
    // Newest first, so a read past `ROW_READ_MS` goes out with the chats most
    // likely to be on screen rather than the oldest.
    const first = listChatIds().toReversed();
    await readAgain(first);
    rereads.first({
      ms: awakeMsSince(firstStarted),
      read: first.length,
    });
    limitEnds.schedule();
    let rev = 0;
    current.rev = rev;
    for (const follower of current.followers) {
      follower.wake?.();
    }
    for await (const moved of mergeGenerators([
      all(records),
      apps,
      refreshes,
      held.due,
      landed.due,
    ])) {
      const started = awakeNow();
      let appsMoved = false;
      if (moved === null) {
        const now = await knownAppSlugs();
        appsMoved = !sameSlugs(now, knownApps);
        knownApps = now;
      }
      const listed = listChatIds();
      const known = new Set(listed);
      const gone: ChatId[] = [];
      for (const id of read) {
        if (!known.has(id)) {
          read.delete(id);
          readAt.delete(id);
          held.drop(id);
          gone.push(id);
        }
      }
      const fresh = listed.filter((id) => !read.has(id) && !overdue.has(id));
      // Rows whose reads ran past `ROW_READ_MS`, now in, taken before the
      // reads this burst makes so a change since reads them again over it.
      const late: { removed: ChatId[]; upserts: Chat[] } = {
        removed: [],
        upserts: [],
      };
      if (moved instanceof Landed) {
        for (const { id, row } of moved.rows) {
          if (known.has(id)) {
            take(id, row, late);
          }
        }
      }
      const ids = unique([
        ...(moved === null
          ? appsMoved
            ? listed
            : []
          : moved instanceof Held
            ? moved.ids
            : moved instanceof Landed
              ? moved.rows.flatMap(({ again, id }) => (again ? [id] : []))
              : Array.isArray(moved)
                ? movedNow(moved)
                : moved.refreshes.map((refresh) => refresh.id)
        ).filter((id) => known.has(id)),
        ...fresh,
      ]);
      const again = await readAgain(ids, gone);
      const removed = [...late.removed, ...again.removed];
      const upserts = [...late.upserts, ...again.upserts];
      // The last late read in sends a patch even when it changed no row, so a
      // follower waiting for every chat to be read hears that it has.
      let lastLanded = false;
      if (moved instanceof Landed) {
        for (const { id } of moved.rows) {
          if (!overdue.has(id)) {
            current.unread.delete(id);
          }
        }
        lastLanded = current.unread.size === 0;
      }
      rereads.burst({
        cause: causeOf(moved),
        fresh: fresh.length,
        listed: listed.length,
        ms: awakeMsSince(started),
        read: ids.length,
      });
      if (upserts.length > 0 || removed.length > 0 || lastLanded) {
        const from = rev;
        rev += 1;
        current.rev = rev;
        send({
          epoch: current.epoch,
          from,
          kind: "patch",
          removed,
          rev,
          upserts,
        });
      }
      if (moved instanceof Refreshes) {
        for (const refresh of moved.refreshes) {
          refresh.done({ epoch: current.epoch, rev });
        }
      }
      limitEnds.schedule();
    }
  } finally {
    limitEnds.stop();
    await records.return();
    // Not awaited: it may be waiting on an app change that ends only when
    // the request's signal does.
    void apps.return(undefined);
    void refreshes.return(undefined);
    held.stop();
    landed.stop();
  }
}

/** What a burst came from, for `chatListRereads`. */
function causeOf(
  moved: RecordChanged[] | Held | Landed | Refreshes | null,
): RereadCause {
  return moved === null
    ? "apps"
    : moved instanceof Held
      ? "held"
      : moved instanceof Landed
        ? "late"
        : moved instanceof Refreshes
          ? "refresh"
          : "records";
}

/** Requests for rows read again, taken together. */
class Refreshes {
  constructor(readonly refreshes: Refresh[]) {}
}

/**
 * The requests for rows read again as they come, all those waiting at once.
 * Each stays in `current.refreshes` until it is answered, so a reading that
 * ends answers every one, those it was reading for included.
 */
async function* refreshesOf(current: Reading): AsyncGenerator<Refreshes> {
  const { signal } = current.stop;
  signal.addEventListener("abort", () => current.wakeRefreshes?.(), {
    once: true,
  });
  while (!signal.aborted) {
    const batch = current.refreshes.filter((refresh) => !refresh.taken);
    if (batch.length === 0) {
      await new Promise<void>((resolve) => {
        current.wakeRefreshes = resolve;
      });
      delete current.wakeRefreshes;
      continue;
    }
    for (const refresh of batch) {
      refresh.taken = true;
    }
    yield new Refreshes(batch);
  }
}

/**
 * Reads a chat's row again once what was asked of it is written, and
 * answers with where the list stands once it has: the `rev` from which the
 * row shows the request, whether or not it changed. None when no list is
 * read in the process, so no reader has anything to wait for.
 */
export function refreshChatRow(id: ChatId): Promise<ListedAt | null> {
  const current = reading;
  if (!current || current.stop.signal.aborted) {
    return Promise.resolve(null);
  }
  return requestRefresh(current, id);
}

/** Asks `current` to read a chat's row again, as `refreshChatRow` does. */
function requestRefresh(
  current: Reading,
  id: ChatId,
): Promise<ListedAt | null> {
  return new Promise((resolve) => {
    const refresh: Refresh = {
      done: (at) => {
        const index = current.refreshes.indexOf(refresh);
        if (index !== -1) {
          current.refreshes.splice(index, 1);
        }
        resolve(at);
      },
      id,
    };
    current.refreshes.push(refresh);
    current.wakeRefreshes?.();
  });
}

/**
 * Reads again the rows stopped at a usage limit once the limit ends by time
 * alone (`limitEndsAt`), which writes nothing a row would hear: `schedule`
 * keeps one timer for the nearest end among the rows, and when it fires asks
 * for the rows come due as `refreshChatRow` does. Called after every read,
 * so a row that changes or goes moves the timer; `stop` clears it.
 */
function usageLimitEnds(current: Reading) {
  const { signal } = current.stop;
  let timer: NodeJS.Timeout | undefined;
  /** When the timer is set to fire, by `Date.now()`. */
  let timerAt: number | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    timerAt = undefined;
  };
  const limitedRows = () =>
    [...current.rows.values()].flatMap((row) => {
      const endsAt = row.status === "limited" ? limitEndsAt(row.id) : undefined;
      return endsAt === undefined ? [] : [{ endsAt, id: row.id }];
    });
  const schedule = () => {
    if (signal.aborted) {
      stop();
      return;
    }
    const ends = limitedRows();
    if (ends.length === 0) {
      stop();
      return;
    }
    const now = Date.now();
    const at = Math.min(
      ...ends.map((end) => end.endsAt),
      now + LONGEST_LIMIT_WAIT_MS,
    );
    if (timer !== undefined && timerAt === at) {
      return;
    }
    stop();
    timerAt = at;
    timer = setTimeout(
      () => {
        timer = undefined;
        timerAt = undefined;
        const due = limitedRows().filter((end) => end.endsAt <= Date.now());
        if (due.length === 0) {
          schedule();
          return;
        }
        for (const { id } of due) {
          void requestRefresh(current, id);
        }
      },
      Math.max(0, at - now),
    );
    timer.unref();
  };
  signal.addEventListener("abort", stop, { once: true });
  return { schedule, stop };
}

/** Chats whose read was held, now due. */
class Held {
  constructor(readonly ids: ChatId[]) {}
}

/**
 * Reads held for later: `hold` makes a chat due after `wait` ms unless it is
 * already held, `drop` lets it go (a read took it in), and `due` yields the
 * chats come due since the last pull.
 */
function heldReads(signal: AbortSignal | undefined) {
  const timers = new Map<ChatId, NodeJS.Timeout>();
  const ready = new Set<ChatId>();
  let wake: (() => void) | undefined;
  let stopped = false;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const stop = () => {
    stopped = true;
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
    notify();
  };
  signal?.addEventListener("abort", stop, { once: true });
  return {
    drop: (id: ChatId) => {
      clearTimeout(timers.get(id));
      timers.delete(id);
      ready.delete(id);
    },
    due: (async function* () {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by stop() while the loop waits
      while (!stopped && !signal?.aborted) {
        if (ready.size === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        const ids = [...ready];
        ready.clear();
        yield new Held(ids);
      }
    })(),
    hold: (id: ChatId, wait: number) => {
      if (timers.has(id) || ready.has(id)) {
        return;
      }
      const timer = setTimeout(() => {
        timers.delete(id);
        ready.add(id);
        notify();
      }, wait);
      timer.unref();
      timers.set(id, timer);
    },
    stop,
  };
}

/** Rows whose reads ran past `ROW_READ_MS`, now in, each saying whether a change moved it meanwhile. */
class Landed {
  constructor(
    readonly rows: { again: boolean; id: ChatId; row: Chat | undefined }[],
  ) {}
}

/**
 * Rows whose reads ended late: `add` hands them in, `fail` a read that
 * failed, which ends the reading as a failed read always has, and `due`
 * yields what came in since the last pull.
 */
function landedReads(signal: AbortSignal | undefined) {
  let rows: Landed["rows"] = [];
  let failed: { error: unknown } | undefined;
  let wake: (() => void) | undefined;
  let stopped = false;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const stop = () => {
    stopped = true;
    notify();
  };
  signal?.addEventListener("abort", stop, { once: true });
  return {
    add: (more: Landed["rows"]) => {
      rows.push(...more);
      notify();
    },
    due: (async function* () {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by stop() while the loop waits
      while (!stopped && !signal?.aborted) {
        if (failed) {
          throw failed.error;
        }
        if (rows.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        const taken = rows;
        rows = [];
        yield new Landed(taken);
      }
    })(),
    fail: (error: unknown) => {
      failed ??= { error };
      notify();
    },
    stop,
  };
}

/** An iterator as a generator, for merging. */
async function* all<T>(source: AsyncIterable<T>): AsyncGenerator<T> {
  yield* source;
}
