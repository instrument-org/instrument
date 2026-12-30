import { type ChatId } from "@instrument-org/workspace/schemas";

/** How long without a key or the pointer before the person counts as away from a computer. */
export const AWAY_AFTER_SECONDS = 2 * 60;

/**
 * How long a finished chat is news to the phone: ten minutes in which the
 * person may leave the computer that told them, and the time it takes for
 * them to count as away. A question is news until it is answered or read.
 */
const DONE_IS_NEWS_MS = (10 * 60 + AWAY_AFTER_SECONDS) * 1000;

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
  /** Whether a turn ended, or the chat waits on the person or was cut off. */
  kind: "done" | "needs-you";
  title: string;
};

/** What a chat's news says of the person having seen it. */
export type ChatStanding = {
  /** Whether what a `needs-you` notice tells of still needs the person: its card is open, or its turn was cut off and nothing went on since. True where the reply asks in its words, which reading it answers for (`unread`). */
  open: boolean;
  unread: boolean;
};

/** Where the person is, as far as their devices say. */
export type Whereabouts = {
  /** Seconds since a key or the pointer moved on this computer. */
  idleSeconds: number;
  /** Whether another of their computers that shows this one's notices says they are using it (`status.json`). */
  inUseElsewhere: boolean;
  locked: boolean;
  /** Whether they have the app open on a phone or an iPad while another of theirs could be told (`in-use.json`). */
  phoneInUse: boolean;
};

/**
 * What to do now with a chat's news: tell the phone, have the computer the
 * person is using show it (`elsewhere`), hold it and look again, or drop it.
 * This computer's own notification is not this one's business.
 *
 * - News they have seen is dropped: the chat stayed unread and no longer is,
 *   on whichever device, or it is not marked and this computer was used since.
 *   A chat on screen when it finished loses its mark at once, so with no one
 *   at the computer since, nobody saw it.
 * - A finished chat's is dropped once it is old (`DONE_IS_NEWS_MS`), wherever
 *   they are: the chat's unread mark says it from then on.
 * - While they have the app open on one phone or iPad it waits, since a
 *   notice goes to all of them.
 * - Otherwise the phone is told once they are at none of their computers, or
 *   at once for a turn they sent from it.
 */
export function phoneNoticeStep({
  at,
  fromPhone,
  kind,
  now,
  standing,
  wasUnread,
  whereabouts: { idleSeconds, inUseElsewhere, locked, phoneInUse },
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
}): "drop" | "elsewhere" | "hold" | "send" {
  if (kind === "needs-you" && !standing.open) {
    return "drop";
  }
  if (!standing.unread && wasUnread) {
    return "drop";
  }
  if (fromPhone && !phoneInUse) {
    return "send";
  }
  const usedSince = now - idleSeconds * 1000 > at;
  if (!standing.unread && usedSince) {
    return "drop";
  }
  if (kind === "done" && now - at > DONE_IS_NEWS_MS) {
    return "drop";
  }
  if (!fromPhone && !locked && idleSeconds < AWAY_AFTER_SECONDS) {
    return "hold";
  }
  if (!fromPhone && inUseElsewhere) {
    return "elsewhere";
  }
  return phoneInUse ? "hold" : "send";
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

/** The news a notice tells of, for a look at whether it still stands. */
export type NoticeNews = {
  /** A turn a crash of the host process cut off, which no settling of the chat follows. */
  cutOff?: boolean;
  /** The card a `needs-you` notice tells of. */
  question?: string;
};

type Held = NoticeNews & {
  /** When the chat's news came. */
  at: number;
  fromPhone: boolean;
  /** Whether a scheduled run has news; absent for any other turn, and a run that stopped short. */
  hasNews?: boolean;
  notice: PhoneNotice;
  /** Whether a scheduled run is what finished. */
  scheduled: boolean;
  /** Whether the computer they were using was given it to show. */
  toldElsewhere: boolean;
  wasUnread: boolean;
};

/**
 * Tells the person of their chats' news where they are when it is not this
 * computer, by `phoneNoticeStep`: on their phone through their own iCloud
 * (`cloudkit/notice.m`), or on the computer they are using, once. News shown
 * there still goes to the phone if they leave with it unread. Waiting news is
 * kept in memory alone, so a quit lets it go. News of a chat that can't be
 * read is held, and a notice of one left up, until it can.
 *
 * One chat's newer news takes the place of what it had waiting. Finished
 * chats within a minute of one another make one more notice, not one each; a
 * question or a scheduled run's news never waits for others. The phone is told
 * of that news as of a chat that needs them, so it comes through where only
 * those do, and a run with none is for a computer alone, whose setting says
 * whether to show it.
 */
export function createPhoneNotices({
  device,
  hasOtherDevice,
  hasPhone,
  log,
  remove,
  save,
  showElsewhere,
  standingOf,
  whereabouts,
}: {
  /** This computer, which its notices are filed under. */
  device: string;
  /** Whether a phone or a second computer uses the workspace. */
  hasOtherDevice: () => boolean;
  hasPhone: () => boolean;
  log: (line: string) => void;
  /** Takes back the notice saved under a name. */
  remove: (name: string) => Promise<unknown>;
  /** Answers false in a build that can never save one. */
  save: (name: string, fields: Record<string, string>) => Promise<boolean>;
  /** Gives a notice to the computer the person is using; answers false where it could not. */
  showElsewhere: (
    notice: PhoneNotice,
    options: { hasNews?: boolean; scheduled: boolean },
  ) => Promise<boolean>;
  /** None where the chat can't be read, as when the host process ends meanwhile. */
  standingOf: (
    chat: ChatId,
    news: NoticeNews,
  ) => Promise<ChatStanding | undefined>;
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
    const standing = await standingOf(one.notice.chat, one);
    if (standing) {
      one.wasUnread ||=
        standing.unread && Date.now() - one.at >= MARK_STANDS_MS;
    }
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

  /** Whether the person has seen a chat's news; none where the chat can't be read. */
  const isSeen = async (one: Held, sentAt: number, place: Whereabouts) => {
    const standing = await read(one);
    if (!standing) {
      return undefined;
    }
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
      if (!standing) {
        continue;
      }
      const step = phoneNoticeStep({
        at: one.at,
        fromPhone: one.fromPhone,
        kind: one.notice.kind,
        now: Date.now(),
        standing,
        wasUnread: one.wasUnread,
        whereabouts: place,
      });
      if (step === "elsewhere" && !one.toldElsewhere) {
        one.toldElsewhere = await showElsewhere(one.notice, {
          ...(one.hasNews !== undefined && { hasNews: one.hasNews }),
          scheduled: one.scheduled,
        });
        if (one.toldElsewhere) {
          log(`${one.notice.kind} notice given to the computer in use`);
        }
      }
      // With no phone to tell, it waits for them to be at a computer again.
      const isWaiting = step === "send" && !(canSave && hasPhone());
      if (step === "elsewhere" || step === "hold" || isWaiting) {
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
      if (one.hasNews === false) {
        log("A scheduled run's notice dropped, with no news for the phone");
        continue;
      }
      if (one.hasNews === true) {
        await send([one], { ...one.notice, kind: "needs-you" });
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
    // While they have the app open on a phone or an iPad these wait too,
    // looked at each time, since they may read one there and close it.
    if (
      gathering.length > 0 &&
      (place.phoneInUse || Date.now() - lastDoneAt >= GATHER_MS)
    ) {
      const chats: Held[] = [];
      const waiting = new Set<Held>();
      for (const one of gathering) {
        const seen = await isSeen(one, one.at, place);
        if (seen || Date.now() - one.at > DONE_IS_NEWS_MS) {
          continue;
        }
        if (seen === undefined || place.phoneInUse) {
          waiting.add(one);
        } else {
          chats.push(one);
        }
      }
      gathering = gathering.filter((one) => waiting.has(one));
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
    /** Takes in a chat's news, to tell them of when it is time. */
    offer: (
      notice: PhoneNotice,
      {
        cutOff = false,
        fromPhone,
        hasNews,
        question,
        scheduled = false,
      }: NoticeNews & {
        fromPhone: boolean;
        hasNews?: boolean;
        scheduled?: boolean;
      },
    ): Promise<void> => {
      // A run with no news takes the place of nothing they are still to hear.
      const isStillToTell =
        held.has(notice.chat) ||
        gathering.some((one) => one.notice.chat === notice.chat);
      if (!hasOtherDevice() || (hasNews === false && isStillToTell)) {
        return Promise.resolve();
      }
      gathering = gathering.filter((one) => one.notice.chat !== notice.chat);
      held.set(notice.chat, {
        at: Date.now(),
        cutOff,
        fromPhone,
        ...(hasNews === undefined ? {} : { hasNews }),
        notice,
        ...(question === undefined ? {} : { question }),
        scheduled,
        toldElsewhere: false,
        wasUnread: false,
      });
      timer ??= setInterval(() => void lookNow(), LOOK_EVERY_MS).unref();
      // Sees the unread mark standing before a phone can have read the chat,
      // which the next look in turn could come too late for.
      setTimeout(() => void lookNow(), MARK_STANDS_MS).unref();
      return lookNow();
    },
  };
}
