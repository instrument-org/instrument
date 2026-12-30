import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { browserTargetOf } from "../../types";
import { NO_MODELS } from "../../test/helpers/no-models";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { chatAskStates } from "./asks";
import { closePageCard } from "./drive-asks";
import { pageShowsFinished } from "./page-finished";
import {
  closeOncePageFinished,
  LOOKS_MAX,
  UNTOUCHED_LOOKS_MAX,
} from "./watch-handed-page";

let page: string | undefined;
let isTouched = true;
let isAsleep = false;
let reads = 0;

vi.mock("./asks", () => ({ chatAskStates: vi.fn() }));
vi.mock("./drive-asks", () => ({ closePageCard: vi.fn() }));
vi.mock("./page-finished", () => ({ pageShowsFinished: vi.fn() }));

const browser = {
  ...createStubBrowserConfig(),
  isGuestAsleep: () => isAsleep,
  pageStanding: () => {
    reads += 1;
    return Promise.resolve(
      page === undefined
        ? undefined
        : { document: "1", mark: page, words: page },
    );
  },
  personInputAt: () => (isTouched ? Date.now() : undefined),
};

const CHAT = ChatIdSchema.parse("2026-12-28-page");
const chat = { browser, chatId: CHAT, tabHost: {} };
const ASK = { id: "ask_1", kind: "permission" };
const ASKED = { reason: "To read your orders.", title: "Sign in" };

const cardIsUp = (live: boolean) => {
  // Cast: only what the watch reads of an ask.
  vi.mocked(chatAskStates).mockResolvedValue([
    { ask: ASK, live },
  ] as unknown as Awaited<ReturnType<typeof chatAskStates>>);
};

const watch = () =>
  closeOncePageFinished(
    { ...chat, askId: ASK.id, models: NO_MODELS },
    browserTargetOf(StoreId.newTabId()),
    ASKED,
  );

const turnTo = async (next: string | undefined, ms: number) => {
  page = next;
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  cardIsUp(true);
  page = "sign in";
  isTouched = true;
  isAsleep = false;
  vi.mocked(pageShowsFinished).mockImplementation((_models, _chat, { now }) =>
    Promise.resolve(now === "orders"),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("closeOncePageFinished", () => {
  it("looks at each page that settles, once more if it stays, and closes the card on the finished one", async () => {
    const watching = watch();
    await turnTo("sign in", 20_000);
    expect(pageShowsFinished).not.toHaveBeenCalled();

    await turnTo("redirecting", 1000);
    await turnTo("code", 20_000);
    await turnTo(undefined, 5000);
    expect(closePageCard).not.toHaveBeenCalled();
    await turnTo("orders", 10_000);
    await watching;

    expect(vi.mocked(pageShowsFinished).mock.calls).toEqual([
      [NO_MODELS, CHAT, { ...ASKED, handedOver: "sign in", now: "code" }],
      [NO_MODELS, CHAT, { ...ASKED, handedOver: "sign in", now: "code" }],
      [NO_MODELS, CHAT, { ...ASKED, handedOver: "sign in", now: "orders" }],
    ]);
    expect(closePageCard).toHaveBeenCalledExactlyOnceWith(chat, ASK, {
      pageFinished: true,
    });
  });

  it("leaves the card up when the page moved on while it was read", async () => {
    vi.mocked(pageShowsFinished).mockImplementationOnce(() => {
      page = "one more step";
      return Promise.resolve(true);
    });
    void watch();
    await vi.advanceTimersByTimeAsync(1000);
    await turnTo("orders", 4000);

    expect(pageShowsFinished).toHaveBeenCalledOnce();
    expect(closePageCard).not.toHaveBeenCalled();
    cardIsUp(false);
    await vi.advanceTimersByTimeAsync(1000);
  });

  it("closes the card on the second look when the first got a finished page wrong", async () => {
    vi.mocked(pageShowsFinished).mockResolvedValueOnce(false);
    const watching = watch();
    await vi.advanceTimersByTimeAsync(1000);
    await turnTo("orders", 15_000);
    await watching;
    expect(closePageCard).toHaveBeenCalledOnce();
  });

  it("looks at a page it could first read only after the person had finished", async () => {
    page = undefined;
    const watching = watch();
    await vi.advanceTimersByTimeAsync(3000);
    await turnTo("orders", 5000);
    await watching;
    expect(closePageCard).toHaveBeenCalledOnce();
  });

  it("keeps most of its looks from a page that changes with nobody touching it", async () => {
    isTouched = false;
    const watching = watch();
    for (let second = 0; second < 200; second += 1) {
      await turnTo(`slide ${"x".repeat(second)}`, 1000);
    }
    expect(pageShowsFinished).toHaveBeenCalledTimes(UNTOUCHED_LOOKS_MAX);

    isTouched = true;
    await turnTo("orders", 10_000);
    await watching;
    expect(closePageCard).toHaveBeenCalledOnce();
  });

  it("stops looking at a page that never settles after its last look", async () => {
    const watching = watch();
    for (let second = 0; second < 400; second += 1) {
      await turnTo(`slide ${"x".repeat(second)}`, 1000);
    }
    await watching;
    expect(pageShowsFinished).toHaveBeenCalledTimes(LOOKS_MAX);
  });

  it("reads a page asleep, less often than one awake", async () => {
    isAsleep = true;
    const watching = watch();
    await turnTo("sign in", 6000);
    const readsBefore = reads;
    await turnTo("sign in", 20_000);
    expect(reads - readsBefore).toBe(4);
    await turnTo("orders", 15_000);
    await watching;
    expect(closePageCard).toHaveBeenCalledOnce();
  });

  it("stops once the person has answered the card", async () => {
    const watching = watch();
    cardIsUp(false);
    await turnTo("orders", 1000);
    await watching;
    expect(pageShowsFinished).not.toHaveBeenCalled();
  });
});
