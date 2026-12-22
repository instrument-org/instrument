import { ChatIdSchema } from "@instrument-org/workspace/electron";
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
      "hold",
    ],
    [
      "they sent it from the phone and are here",
      { fromPhone: true, whereabouts: HERE },
      "send",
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
      "they worked here past half an hour with it unread",
      { now: 31 * MINUTE, whereabouts: HERE },
      "drop",
    ],
    [
      "they worked at another computer past half an hour",
      { now: 31 * MINUTE, whereabouts: { ...AWAY, inUseElsewhere: true } },
      "hold",
    ],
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
  let saved: { name: string; title: string | undefined }[];
  let removed: string[];

  const news = (chat: string, kind: "done" | "needs-you" = "done") => ({
    body: "Done.",
    chat: ChatIdSchema.parse(chat),
    kind,
    title: chat,
  });
  const create = () =>
    createPhoneNotices({
      device: "dev_TEST",
      isOn: () => true,
      log: () => undefined,
      remove: (name) => Promise.resolve(removed.push(name)),
      save: (name, { title }) => {
        saved.push({ name, title });
        return Promise.resolve(true);
      },
      standingOf: (chat) =>
        Promise.resolve(standings.get(chat) ?? { open: true, unread: true }),
      whereabouts: () => Promise.resolve(place),
    });

  beforeEach(() => {
    vi.useFakeTimers();
    place = AWAY;
    standings = new Map();
    saved = [];
    removed = [];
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

  it("takes a notice back once its chat is read", async () => {
    await create().offer(news("trip"), { fromPhone: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(removed).toEqual([]);
    standings.set("trip", { open: false, unread: false });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(removed).toEqual([saved[0]?.name]);
  });
});
