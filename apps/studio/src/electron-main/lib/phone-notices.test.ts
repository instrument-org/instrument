import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type ChatStanding,
  createPhoneNotices,
  phoneNoticeStep,
  type Whereabouts,
} from "./phone-notices";

const MINUTE = 60_000;
const AWAY: Whereabouts = {
  idleSeconds: 600,
  inUseElsewhere: false,
  locked: false,
  phoneInUse: false,
};
const HERE: Whereabouts = { ...AWAY, idleSeconds: 5 };

describe("phoneNoticeStep", () => {
  const base = {
    at: 0,
    fromPhone: false,
    kind: "done",
    now: MINUTE,
    standing: { open: false, unread: true },
    wasUnread: true,
    whereabouts: AWAY,
  } as const;

  it.each([
    ["they are away", {}, "send"],
    ["they work here", { whereabouts: HERE }, "hold"],
    [
      "the screen is locked",
      { whereabouts: { ...HERE, locked: true } },
      "send",
    ],
    [
      "they work at another computer",
      { whereabouts: { ...AWAY, inUseElsewhere: true } },
      "elsewhere",
    ],
    [
      "they work here and another computer still says they are there",
      { whereabouts: { ...HERE, inUseElsewhere: true } },
      "hold",
    ],
    [
      "they sent it from the phone and are here",
      { fromPhone: true, whereabouts: HERE },
      "send",
    ],
    [
      "they have the app open on one of their phones",
      { whereabouts: { ...AWAY, phoneInUse: true } },
      "hold",
    ],
    [
      "they sent it from a phone and have the app open on one",
      { fromPhone: true, whereabouts: { ...AWAY, phoneInUse: true } },
      "hold",
    ],
    [
      "a computer shows it and a phone is open too",
      { whereabouts: { ...AWAY, inUseElsewhere: true, phoneInUse: true } },
      "elsewhere",
    ],
    [
      "they sent it from a phone and have read it since",
      { fromPhone: true, standing: { open: false, unread: false } },
      "drop",
    ],
    ["it was read", { standing: { open: false, unread: false } }, "drop"],
    [
      "its chat was on screen and nobody touched the computer since",
      { standing: { open: false, unread: false }, wasUnread: false },
      "send",
    ],
    [
      "its chat was on screen and they used the computer since",
      {
        standing: { open: false, unread: false },
        wasUnread: false,
        whereabouts: HERE,
      },
      "drop",
    ],
    [
      "they left ten minutes after it finished, and count as away two later",
      { now: 12 * MINUTE },
      "send",
    ],
    ["it finished longer ago than that", { now: 13 * MINUTE }, "drop"],
    [
      "a question has waited for hours",
      {
        kind: "needs-you",
        now: 300 * MINUTE,
        standing: { open: true, unread: true },
      },
      "send",
    ],
    ["the question was answered", { kind: "needs-you" }, "drop"],
  ] as const)("when %s", (_label, change, step) => {
    expect(phoneNoticeStep({ ...base, ...change })).toBe(step);
  });
});

describe("createPhoneNotices", () => {
  let place: Whereabouts;
  let standings: Map<string, ChatStanding>;
  /** The chats that can't be read. */
  let unreadable: Set<string>;
  let saved: {
    kind: string | undefined;
    name: string;
    title: string | undefined;
  }[];
  let removed: string[];
  let shownElsewhere: string[];
  /** Whether a notice can be given to the computer in use. */
  let canShowElsewhere: boolean;
  let hasPhone: boolean;

  const news = (chat: string, kind: "done" | "needs-you" = "done") => ({
    body: "Done.",
    chat: ChatIdSchema.parse(chat),
    kind,
    title: chat,
  });
  const create = () =>
    createPhoneNotices({
      device: "dev_TEST",
      hasOtherDevice: () => true,
      hasPhone: () => hasPhone,
      log: () => undefined,
      remove: (name) => Promise.resolve(removed.push(name)),
      save: (name, { kind, title }) => {
        saved.push({ kind, name, title });
        return Promise.resolve(true);
      },
      showElsewhere: ({ title }) => {
        if (canShowElsewhere) {
          shownElsewhere.push(title);
        }
        return Promise.resolve(canShowElsewhere);
      },
      standingOf: (chat) =>
        Promise.resolve(
          unreadable.has(chat)
            ? undefined
            : (standings.get(chat) ?? { open: true, unread: true }),
        ),
      whereabouts: () => Promise.resolve(place),
    });

  beforeEach(() => {
    vi.useFakeTimers();
    place = AWAY;
    standings = new Map();
    unreadable = new Set();
    saved = [];
    removed = [];
    shownElsewhere = [];
    canShowElsewhere = true;
    hasPhone = true;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells of a chat once they walk away, and once only", async () => {
    place = HERE;
    await create().offer(news("trip"), { fromPhone: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved).toEqual([]);
    place = AWAY;
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["trip"]);
  });

  it("never tells of a chat read on the iPad between two looks", async () => {
    place = { ...AWAY, phoneInUse: true };
    await create().offer(news("trip"), { fromPhone: true });
    await vi.advanceTimersByTimeAsync(5000);
    standings.set("trip", { open: false, unread: false });
    place = AWAY;
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(saved).toEqual([]);
  });

  it("tells the phone of a chat left unread on the iPad", async () => {
    place = { ...AWAY, phoneInUse: true };
    await create().offer(news("trip"), { fromPhone: true });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved).toEqual([]);
    place = AWAY;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["trip"]);
  });

  it("has the computer in use show a chat once, and tells the phone if they leave it unread", async () => {
    place = { ...AWAY, inUseElsewhere: true };
    await create().offer(news("trip"), { fromPhone: false });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(shownElsewhere).toEqual(["trip"]);
    expect(saved).toEqual([]);
    place = AWAY;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["trip"]);
  });

  it("gives a chat to the computer in use again where that failed", async () => {
    place = { ...AWAY, inUseElsewhere: true };
    canShowElsewhere = false;
    await create().offer(news("trip"), { fromPhone: false });
    canShowElsewhere = true;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(shownElsewhere).toEqual(["trip"]);
  });

  it("never tells the phone late of a chat, and still does of a question", async () => {
    place = { ...AWAY, inUseElsewhere: true };
    const phone = create();
    await phone.offer(news("trip"), { fromPhone: false });
    await phone.offer(news("folder", "needs-you"), {
      fromPhone: false,
      question: "ask-1",
    });
    await vi.advanceTimersByTimeAsync(75 * MINUTE);
    place = AWAY;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["folder"]);
  });

  it("waits for a computer to come into use where there is no phone", async () => {
    hasPhone = false;
    await create().offer(news("trip"), { fromPhone: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(shownElsewhere).toEqual([]);
    place = { ...AWAY, inUseElsewhere: true };
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(shownElsewhere).toEqual(["trip"]);
    expect(saved).toEqual([]);
  });

  it("tells of a chat left on screen, whose mark goes the moment it lands", async () => {
    const leftAt = Date.now() - MINUTE;
    place = {
      ...AWAY,
      get idleSeconds() {
        return (Date.now() - leftAt) / 1000;
      },
    };
    await create().offer(news("trip"), { fromPhone: false });
    standings.set("trip", { open: false, unread: false });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["trip"]);
    expect(removed).toEqual([]);
  });

  it("gathers chats that finish together, and lets a question through", async () => {
    const phone = create();
    await phone.offer(news("one"), { fromPhone: false });
    await phone.offer(news("two"), { fromPhone: false });
    await phone.offer(news("three"), { fromPhone: false });
    await phone.offer(news("four", "needs-you"), {
      fromPhone: false,
      question: "ask-1",
    });
    expect(saved.map(({ title }) => title)).toEqual(["one", "four"]);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(saved.map(({ title }) => title)).toEqual([
      "one",
      "four",
      "2 more chats finished",
    ]);
  });

  describe("chats gathered as they open the app on an iPad", () => {
    const gathered = async () => {
      const phone = create();
      for (const chat of ["one", "two", "three"]) {
        await phone.offer(news(chat), { fromPhone: false });
      }
      place = { ...AWAY, phoneInUse: true };
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      expect(saved.map(({ title }) => title)).toEqual(["one"]);
    };

    it("wait until they close it, without the one read there", async () => {
      await gathered();
      standings.set("two", { open: false, unread: false });
      await vi.advanceTimersByTimeAsync(MINUTE);
      place = AWAY;
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(saved.map(({ title }) => title)).toEqual(["one", "three"]);
    });

    it("are let go once they are old", async () => {
      await gathered();
      await vi.advanceTimersByTimeAsync(12 * MINUTE);
      place = AWAY;
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(saved.map(({ title }) => title)).toEqual(["one"]);
    });
  });

  it("tells of a scheduled run's news at once, as of a chat that needs them", async () => {
    const phone = create();
    await phone.offer(news("one"), { fromPhone: false });
    await phone.offer(news("ferry"), { fromPhone: false, hasNews: true });
    expect(saved.map(({ kind, title }) => [title, kind])).toEqual([
      ["one", "done"],
      ["ferry", "needs-you"],
    ]);
  });

  it("gives a scheduled run with no news to a computer in use, and never to the phone", async () => {
    place = { ...AWAY, inUseElsewhere: true };
    const phone = create();
    await phone.offer(news("ferry"), { fromPhone: false, hasNews: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(shownElsewhere).toEqual(["ferry"]);
    place = AWAY;
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(saved).toEqual([]);
  });

  it("still tells of a gathered reply when a run after it in the chat has no news", async () => {
    const phone = create();
    await phone.offer(news("one"), { fromPhone: false });
    await phone.offer(news("ferry"), { fromPhone: false });
    await phone.offer(news("ferry"), { fromPhone: false, hasNews: false });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["one", "ferry"]);
  });

  it("still tells of a run's question when the run after it has no news", async () => {
    place = HERE;
    const phone = create();
    await phone.offer(news("ferry", "needs-you"), {
      fromPhone: false,
      hasNews: true,
    });
    await phone.offer(news("ferry"), { fromPhone: false, hasNews: false });
    place = AWAY;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved.map(({ kind }) => kind)).toEqual(["needs-you"]);
  });

  it("tells of a question whose chat can't be read once it can", async () => {
    unreadable.add("folder");
    await create().offer(news("folder", "needs-you"), {
      fromPhone: true,
      question: "ask-1",
    });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved).toEqual([]);
    unreadable.clear();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["folder"]);
  });

  it("gathers a finished chat once it can be read", async () => {
    const phone = create();
    await phone.offer(news("one"), { fromPhone: false });
    await phone.offer(news("two"), { fromPhone: false });
    unreadable.add("two");
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["one"]);
    unreadable.clear();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(saved.map(({ title }) => title)).toEqual(["one", "two"]);
  });

  it("takes a notice back once its chat is read", async () => {
    await create().offer(news("trip"), { fromPhone: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(removed).toEqual([]);
    standings.set("trip", { open: false, unread: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(removed).toEqual([saved[0]?.name]);
  });
});
