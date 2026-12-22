import { type ChatId } from "@instrument-org/workspace/electron";

/** How long without a key or the pointer before the person counts as away from a computer. */
export const AWAY_AFTER_SECONDS = 2 * 60;

/**
 * How long a finished chat's notice waits while the person works at this
 * computer without opening the chat: its own notification told them, and by
 * then leaving is no reason to say it again. A question's waits until it is
 * answered or read.
 */
const HELD_HERE_MS = 30 * 60 * 1000;

/** How long it waits while they work at another of their computers, which may not have told them. */
const HELD_ELSEWHERE_MS = 4 * 60 * 60 * 1000;

/** How often the waiting notices, and the sent ones not read yet, are looked at again. */
const LOOK_EVERY_MS = 15 * 1000;

/**
 * How long a chat's unread mark must have stood to count. A chat on screen as
 * it finishes is marked and at once marked read, whether or not anyone is
 * there to see it.
 */
const MARK_STANDS_MS = 1000;

/** How long after one finished chat is told of that others are gathered into one notice. */
const GATHER_MS = 60 * 1000;

/** How long a sent notice is watched, to take it back once its chat is read. */
const WATCHED_MS = 24 * 60 * 60 * 1000;

/**
 * How many notices a computer keeps in the person's CloudKit database. Each
 * is written over the oldest, so their words never pile up there.
 */
const KEPT_NOTICES = 50;

export type PhoneNotice = {
  body: string;
  chat: ChatId;
  /** Whether a turn ended or the chat waits on the person. */
  kind: "done" | "needs-you";
  title: string;
};

/** What a chat's news says of the person having seen it. */
export type ChatStanding = {
  /** Whether the question a `needs-you` notice asks is still open. */
  open: boolean;
  unread: boolean;
};

/** Where the person is, as far as their computers know. */
export type Whereabouts = {
  /** Seconds since a key or the pointer moved on this computer. */
  idleSeconds: number;
  /** Whether another of their computers says they are using it (`status.json`). */
  inUseElsewhere: boolean;
  locked: boolean;
};

/**
 * What to do now with a chat's news: tell the phone, hold it and look again,
 * or drop it.
 *
 * - A turn the person sent from their phone is told there at once.
 * - News they have seen is dropped: the chat stayed unread and no longer is,
 *   on whichever device, or it is not marked and this computer was used since.
 *   A chat on screen when it finished loses its mark at once, so with no one
 *   at the computer since, nobody saw it.
 * - Otherwise it goes once they are at none of their computers.
 */
export function phoneNoticeStep({
  at,
  fromPhone,
  kind,
  now,
  standing,
  wasUnread,
  whereabouts: { idleSeconds, inUseElsewhere, locked },
}: {
  /** When the chat's news came, epoch milliseconds. */
  at: number;
  fromPhone: boolean;
  kind: PhoneNotice["kind"];
  now: number;
  standing: ChatStanding;
  /** Whether the chat's unread mark outlasted its finish (`MARK_STANDS_MS`). */
  wasUnread: boolean;
  whereabouts: Whereabouts;
}): "drop" | "hold" | "send" {
  if (kind === "needs-you" && !standing.open) {
    return "drop";
  }
  if (fromPhone) {
    return "send";
  }
  const usedSince = now - idleSeconds * 1000 > at;
  if (!standing.unread && (wasUnread || usedSince)) {
    return "drop";
  }
  const isHere = !locked && idleSeconds < AWAY_AFTER_SECONDS;
  if (
    kind === "done" &&
    now - at > (isHere ? HELD_HERE_MS : HELD_ELSEWHERE_MS)
  ) {
    return "drop";
  }
  return isHere || inUseElsewhere ? "hold" : "send";
}

/** Several finished chats as one notice, which opens no one chat. */
function gatheredNotice(notices: readonly PhoneNotice[]) {
  return {
    body: notices.map(({ title }) => title).join(", "),
    chat: "",
    kind: "done",
    title: `${notices.length} more chats finished`,
  };
}

type Held = {
  /** When the chat's news came. */
  at: number;
  fromPhone: boolean;
  notice: PhoneNotice;
  /** The question a `needs-you` notice asks. */
  question?: string;
  wasUnread: boolean;
};

/**
 * Tells the person's phone of their chats' news through their own iCloud
 * (`cloudkit/notice.m`), by `phoneNoticeStep`. Waiting news is kept in
 * memory alone, so a quit lets it go.
 *
 * One chat's newer news takes the place of what it had waiting. Finished
 * chats within a minute of one another make one more notice, not one each; a
 * question never waits for others.
 */
export function createPhoneNotices({
  device,
  isOn,
  log,
  remove,
  save,
  standingOf,
  whereabouts,
}: {
  /** This computer, which its notices are filed under. */
  device: string;
  /** Whether the phone is to be told of anything now. */
  isOn: () => boolean;
  log: (line: string) => void;
  /** Takes back the notice saved under a name. */
  remove: (name: string) => Promise<unknown>;
  /** Answers false in a build that can never save one. */
  save: (name: string, fields: Record<string, string>) => Promise<boolean>;
  standingOf: (chat: ChatId, question?: string) => Promise<ChatStanding>;
  whereabouts: () => Promise<Whereabouts>;
}) {
  const held = new Map<ChatId, Held>();
  let gathering: Held[] = [];
  /** The sent notices whose chats are not read yet, by record name. */
  const sent = new Map<string, { chats: Held[]; sentAt: number }>();
  let lastDoneAt = Number.NEGATIVE_INFINITY;
  // Begins anywhere, so an app opened often does not write over the same few.
  let count = Math.floor(Math.random() * KEPT_NOTICES);
  let canSave = true;
  let timer: NodeJS.Timeout | undefined;
  // One look at a time, so one slow to read a chat can't send it twice.
  let looks = Promise.resolve();

  const read = async (one: Held) => {
    const standing = await standingOf(one.notice.chat, one.question);
    one.wasUnread ||= standing.unread && Date.now() - one.at >= MARK_STANDS_MS;
    return standing;
  };

  const send = async (chats: Held[], fields: Record<string, string>) => {
    count += 1;
    const name = `${device}-${count % KEPT_NOTICES}`;
    const sentAt = Date.now();
    canSave = await save(name, { ...fields, device });
    if (canSave) {
      sent.set(name, { chats, sentAt });
      log(
        `${fields.kind ?? ""} notice sent, ${sentAt - (chats[0]?.at ?? sentAt)} ms`,
      );
    }
  };

  const isSeen = async (one: Held, sentAt: number, place: Whereabouts) => {
    const standing = await read(one);
    return (
      (one.question !== undefined && !standing.open) ||
      (!standing.unread &&
        (one.wasUnread || Date.now() - place.idleSeconds * 1000 > sentAt))
    );
  };

  const look = async () => {
    const place = await whereabouts();
    for (const [chat, one] of held) {
      const standing = await read(one);
      const step = phoneNoticeStep({
        at: one.at,
        fromPhone: one.fromPhone,
        kind: one.notice.kind,
        now: Date.now(),
        standing,
        wasUnread: one.wasUnread,
        whereabouts: place,
      });
      if (step === "hold") {
        continue;
      }
      // Newer news of the chat may have come while this look read it.
      if (held.get(chat) === one) {
        held.delete(chat);
      }
      if (step === "drop") {
        log(`${one.notice.kind} notice dropped, seen or old`);
        continue;
      }
      if (
        one.notice.kind === "done" &&
        !one.fromPhone &&
        Date.now() - lastDoneAt < GATHER_MS
      ) {
        gathering.push(one);
        continue;
      }
      if (one.notice.kind === "done") {
        lastDoneAt = Date.now();
      }
      await send([one], one.notice);
    }
    if (gathering.length > 0 && Date.now() - lastDoneAt >= GATHER_MS) {
      const chats: Held[] = [];
      for (const one of gathering) {
        if (!(await isSeen(one, one.at, place))) {
          chats.push(one);
        }
      }
      gathering = [];
      const [first] = chats;
      if (first) {
        lastDoneAt = Date.now();
        await send(
          chats,
          chats.length === 1
            ? first.notice
            : gatheredNotice(chats.map(({ notice }) => notice)),
        );
      }
    }
    for (const [name, { chats, sentAt }] of sent) {
      if (Date.now() - sentAt > WATCHED_MS) {
        sent.delete(name);
        continue;
      }
      const seen = await Promise.all(
        chats.map((one) => isSeen(one, sentAt, place)),
      );
      if (seen.every(Boolean)) {
        sent.delete(name);
        await remove(name);
      }
    }
    if (held.size + gathering.length + sent.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const lookNow = () => {
    looks = looks.then(look).catch((error: unknown) => {
      log(`A look at the phone's notices failed: ${String(error)}`);
    });
    return looks;
  };

  return {
    /** Takes in a chat's news, to tell the phone of when it is time. */
    offer: (
      notice: PhoneNotice,
      { fromPhone, question }: { fromPhone: boolean; question?: string },
    ): Promise<void> => {
      if (!canSave || !isOn()) {
        return Promise.resolve();
      }
      gathering = gathering.filter((one) => one.notice.chat !== notice.chat);
      held.set(notice.chat, {
        at: Date.now(),
        fromPhone,
        notice,
        ...(question === undefined ? {} : { question }),
        wasUnread: false,
      });
      timer ??= setInterval(() => void lookNow(), LOOK_EVERY_MS).unref();
      return lookNow();
    },
  };
}
