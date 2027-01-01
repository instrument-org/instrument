import os from "node:os";
import { setImmediate } from "node:timers/promises";
import path from "node:path";
import ms from "ms";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { type Ask, type ChatAtWork } from "@instrument-org/workspace/chats";
import { newDeviceId, NOTICE_FRESH_MS } from "@instrument-org/workspace/device";
import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import { type AgentNews } from "@instrument-org/workspace/workspace-host-protocol";

import { type KnownFacts } from "./agent-facts";

/** The notifications put up, as title and body, and what the app and the setting say. */
const electron = vi.hoisted(() => ({
  /** How many times the host was asked for anything. */
  asked: 0,
  inFront: false,
  followed: new Map<string, (item: unknown) => Promise<void> | void>(),
  idleState: "active" as "active" | "locked",
  mode: "unfocused" as "always" | "needs-you" | "never" | "unfocused",
  shown: [] as string[],
}));

/** The notices saved for the person's phone, and whether the host reads a chat. */
const phone = vi.hoisted(() => ({
  readsChats: true,
  removed: [] as string[],
  saved: [] as { body?: string; kind?: string; title?: string }[],
}));
vi.mock("./mac-native", () => ({
  deleteNotice: (name: string) => {
    phone.removed.push(name);
    return Promise.resolve({});
  },
  saveNotice: (
    _name: string,
    { body, kind, title }: Record<string, string>,
  ) => {
    phone.saved.push({ body, kind, title });
    return Promise.resolve({});
  },
}));

vi.mock("electron", () => ({
  app: { isPackaged: true, on: () => undefined },
  BrowserWindow: {},
  Notification: class {
    static isSupported() {
      return true;
    }
    readonly #shows: string;
    constructor({
      body,
      subtitle,
      title,
    }: {
      body: string;
      subtitle?: string;
      title: string;
    }) {
      this.#shows = [title, subtitle, body].filter(Boolean).join(": ");
    }
    close() {}
    on() {}
    once() {}
    show() {
      electron.shown.push(this.#shows);
    }
  },
  powerMonitor: {
    getSystemIdleState: () => electron.idleState,
    getSystemIdleTime: () => 0,
  },
}));
vi.mock("@/electron-main/lib/electron-logger", () => {
  const quiet = {
    error: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  };
  return { logger: { scope: () => quiet } };
});
vi.mock("@/electron-main/lib/main-place", () => ({
  mainDevicesFolder: () => ({
    devicesDir: path.join(os.tmpdir(), "no-devices-of-this-test"),
  }),
}));
const dropOldDeviceNotices = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@instrument-org/workspace/device", async (original) => ({
  ...(await original<object>()),
  dropOldDeviceNotices,
}));
vi.mock("./follow-host", () => ({
  followHost: (
    _open: unknown,
    { each, what }: { each: (item: unknown) => void; what: string },
  ) => {
    electron.followed.set(what, each);
  },
}));
/** The last quit's notifications: what asks whether one still stands, and the chat it is of. */
const kept = vi.hoisted(() => ({
  asks: [] as unknown[],
  chat: undefined as
    | undefined
    | { status: string; unread: boolean; working?: boolean },
  stands: undefined as ((one: object) => Promise<boolean>) | undefined,
}));
vi.mock("./kept-notifications", () => ({
  noteNotificationUp: () => () => undefined,
  putNotificationsBack: ({ stands }: { stands: typeof kept.stands }) => {
    kept.stands = stands;
    return Promise.resolve();
  },
}));
/** What the reply of each chat asks in its words, once its check answers. */
const replies = vi.hoisted(() => ({
  questionOf: (_chatId: string): Promise<string | undefined> =>
    Promise.resolve(undefined),
  /** What a scheduled run has for the person, once its check answers. */
  runNews: (): Promise<{
    hasNews?: boolean;
    question?: string;
    stoppedShort?: true;
  }> => Promise.resolve({ hasNews: true }),
  /** The chat's title as the notification goes up, where it can be read. */
  titleNow: undefined as string | undefined,
}));
vi.mock("./workspace-host-client", () => ({
  hostClient: () => {
    const read = <T>(what: T) => {
      electron.asked += 1;
      return phone.readsChats
        ? Promise.resolve(what)
        : Promise.reject(new Error("The run of the host ended"));
    };
    return {
      internal: {
        chats: {
          openAsks: () => read(kept.asks),
          replyQuestion: ({ chatId }: { chatId: string }) =>
            replies.questionOf(chatId),
        },
        schedules: { runNews: () => replies.runNews() },
      },
      workspace: {
        chats: { byId: () => read(kept.chat) },
        devices: {
          inUseElsewhere: () => Promise.resolve(false),
          phoneInUse: () => Promise.resolve(false),
        },
      },
    };
  },
  hostClientNow: () => ({
    internal: {
      chats: {
        chatTitle: () =>
          replies.titleNow === undefined
            ? Promise.reject(new Error("The run of the host ended"))
            : Promise.resolve(replies.titleNow),
      },
    },
  }),
}));
/** Whether the person has the Flights chat in front of them. */
const screen = vi.hoisted(() => ({ hasChat: false }));
vi.mock("./chat-in-front", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-in-front")>()),
  isChatInFront: () => screen.hasChat,
}));
vi.mock("@/electron-main/windows/app-in-front", () => ({
  isAppInFront: () => Promise.resolve(electron.inFront),
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => electron.mode }),
}));

const {
  cardNotice,
  cardsAtRest,
  cardToAnswer,
  needsYouNotice,
  markTurnFromPhone,
  unmarkTurnFromPhone,
  phoneNotice,
  settledNotice,
  shouldShowAgentCompletionNotification,
  startAgentCompletionNotifications,
} = await import("./agent-completion-notifications");

const base = {
  askedAt: new Date(0),
  askers: [],
  computer: "Studio Mac",
  device: "device-1",
  here: true,
  id: "ask-1",
} as const;

type PermissionAsk = Extract<Ask, { target: string }>;

function folderAsk(change: Partial<PermissionAsk> = {}): PermissionAsk {
  return {
    ...base,
    answerable: true,
    kind: "folder",
    status: "open",
    target: "/Users/mac-user/Documents",
    ...change,
  } as PermissionAsk; // the device id is branded
}

type QuestionAsk = Extract<Ask, { kind: "question" }>;

function questionAsk(change: Partial<QuestionAsk> = {}): QuestionAsk {
  return {
    ...base,
    answerable: true,
    kind: "question",
    messageId: "message-1",
    question: "Which flight should I book?",
    questions: ["Which flight should I book?"],
    ...change,
  } as QuestionAsk; // the device and message ids are branded
}

type SignInAsk = Extract<Ask, { kind: "sign-in" }>;

function signInAsk(change: Partial<SignInAsk> = {}): SignInAsk {
  return {
    ...base,
    answerable: true,
    apps: [{ name: "Slack", slug: "slack", standing: "waiting" }],
    kind: "sign-in",
    messageId: "message-1",
    partId: "part-1",
    ...change,
  } as SignInAsk; // the device, message and part ids are branded
}

type PickAsk = Extract<Ask, { kind: "pick" }>;

function pickAsk(change: Partial<PickAsk> = {}): PickAsk {
  return {
    ...base,
    kind: "pick",
    messageId: "message-1",
    of: "files",
    partId: "part-1",
    what: "your signed lease",
    ...change,
  } as PickAsk; // the device, message and part ids are branded
}

type PrintAsk = Extract<Ask, { kind: "print" }>;

function printAsk(change: Partial<PrintAsk> = {}): PrintAsk {
  return {
    ...base,
    file: "/Users/mac-user/Documents/lease.pdf",
    kind: "print",
    pageCount: 2,
    settings: { copies: 1, printer: "Office" },
    ...change,
  } as PrintAsk; // the device id is branded
}

describe("cardNotice", () => {
  it("offers Allow and Don’t allow on a folder card", () => {
    expect(cardNotice(folderAsk())).toMatchInlineSnapshot(`
      {
        "buttons": true,
        "line": "Can Instrument use “Documents”?",
      }
    `);
  });

  it.each([".ssh", ".config/gh", "Library/Application Support/Google/Chrome"])(
    "leaves the buttons off a card for %s, whose warning only the card shows",
    (place) => {
      expect(
        cardNotice(folderAsk({ target: path.join(os.homedir(), place) })),
      ).toMatchObject({ buttons: false });
    },
  );

  it("asks about a file by its name", () => {
    expect(
      cardNotice(folderAsk({ file: true, target: "/Users/mac-user/notes.txt" }))
        ?.line,
    ).toMatchInlineSnapshot(`"Can Instrument change “notes.txt”?"`);
  });

  it.each([
    ["waiting on the system", folderAsk({ status: "macos-asking" })],
    [
      "answered already",
      folderAsk({
        answered: { by: "iPhone", decision: "allowed", taken: false },
      }),
    ],
    ["another computer must answer", folderAsk({ answerable: false })],
    ["to sign in on another computer", signInAsk({ here: false })],
    ["to choose files on another computer", pickAsk({ here: false })],
    [
      "asking a question its turn still holds",
      questionAsk({ answerable: false, held: true }),
    ],
  ])("tells of nothing for a card %s", (_name, ask) => {
    expect(cardNotice(ask)).toBeUndefined();
  });

  it("counts the apps on a sign-in card past two", () => {
    const app = { name: "Slack", slug: "slack", standing: "waiting" } as const;
    expect(
      cardNotice(
        signInAsk({
          apps: [
            app,
            { ...app, name: "Notion", slug: "notion" },
            { ...app, name: "Linear", slug: "linear" },
          ],
        }),
      )?.line,
    ).toBe("Connect 3 apps");
  });

  it("asks for another account of a service that has one", () => {
    expect(
      cardNotice(
        signInAsk({
          apps: [
            {
              another: true,
              name: "Slack",
              slug: "slack-2",
              standing: "waiting",
            },
          ],
        }),
      )?.line,
    ).toBe("Connect another Slack account");
  });

  it("names an app once for a row of its own and one for its API", () => {
    const app = { name: "Slack", slug: "slack", standing: "waiting" } as const;
    expect(
      cardNotice(signInAsk({ apps: [app, { ...app, slug: "slack.api" }] }))
        ?.line,
    ).toBe("Connect Slack");
  });

  it("names the address a saved key is asked to go to, and no app that is connected already", () => {
    const row: SignInAsk["apps"][number] = {
      hosts: ["https://uploads.shelfmark.example"],
      name: "Shelfmark",
      slug: "shelfmark",
      standing: "waiting",
    };
    const lineFor = (...apps: SignInAsk["apps"]) =>
      cardNotice(signInAsk({ apps }))?.line;

    expect(lineFor(row)).toBe(
      "Send your Shelfmark key to uploads.shelfmark.example?",
    );
    expect(lineFor(row, { ...row, name: "Slack", slug: "slack" })).toBe(
      "Send your keys to new addresses?",
    );
    expect(
      lineFor(row, { name: "Slack", slug: "slack", standing: "waiting" }),
    ).toBe("Connect Slack");
  });

  it("cuts a long question to one line", () => {
    const line = cardNotice(
      questionAsk({ question: `Which one?\n${"word ".repeat(60)}` }),
    )?.line;
    expect(line).toMatch(/^Which one\? word .*word…$/);
  });
});

describe("settledNotice", () => {
  const settled = (
    asks: Ask[],
    {
      body,
      offered = [],
      platform = "darwin",
      question,
    }: {
      body?: string;
      offered?: string[];
      platform?: NodeJS.Platform;
      question?: string;
    } = {},
  ) =>
    settledNotice({
      asks,
      body,
      offered: new Set(offered),
      platform,
      question,
    });

  it.each([
    ["darwin", { body: "The cart is ready.", subtitle: "Swap the pretzels?" }],
    ["win32", { body: "Swap the pretzels?\nThe cart is ready." }],
  ] as const)(
    "puts a question asked in the reply’s words over it on %s",
    (platform, shown) => {
      expect(
        settled([], {
          body: "The cart is ready.",
          platform,
          question: "Swap the pretzels?",
        }),
      ).toEqual({ ...shown, asksInWords: true });
    },
  );

  it.each([
    ["a folder", folderAsk(), true, "Can Instrument use “Documents”?"],
    [
      "an app",
      folderAsk({ kind: "app", target: "Slack" }),
      false,
      "Can Instrument use Slack?",
    ],
    [
      "an administrator command",
      folderAsk({ kind: "admin" }),
      false,
      "Run as administrator?",
    ],
    [
      "a page",
      folderAsk({
        kind: "page",
        page: { title: "", url: "https://www.example.com/a" },
      }),
      false,
      "Waiting for you on example.com",
    ],
    ["a question", questionAsk(), false, "Which flight should I book?"],
    ["a sign-in", signInAsk(), false, "Connect Slack"],
    ["a pick", pickAsk(), false, "Choose your signed lease"],
    ["a print", printAsk(), false, "Print “lease.pdf”?"],
  ])(
    "tells of %s card a turn that said nothing left, by its line",
    (_name, ask, buttons, line) => {
      expect(settled([ask])).toEqual({
        body: line,
        card: { buttons, id: "ask-1" },
      });
    },
  );

  it.each([
    [
      "over the reply on macOS",
      "darwin",
      { body: "Two flights fit.", subtitle: "Which flight should I book?" },
    ],
    [
      "in place of the reply elsewhere",
      "win32",
      { body: "Which flight should I book?" },
    ],
  ] as const)("puts a card’s line %s", (_name, platform, shown) => {
    expect(
      settled([questionAsk()], { body: "Two flights fit.", platform }),
    ).toEqual({ ...shown, card: { buttons: false, id: "ask-1" } });
  });

  it("says nothing for a turn that said nothing and left no card", () => {
    expect(settled([])).toBeUndefined();
  });

  it.each([
    ["a folder card", folderAsk({ answerable: false })],
    ["a print card", printAsk({ here: false })],
  ])("says nothing of %s that is another computer’s", (_name, ask) => {
    expect(settled([ask])).toBeUndefined();
  });

  it("tells of the first card this computer can answer", () => {
    expect(
      settled([folderAsk({ answerable: false }), questionAsk({ id: "ask-2" })]),
    ).toMatchObject({ card: { id: "ask-2" } });
  });

  it("tells of the reply alone once a notification told of the card", () => {
    expect(settled([folderAsk()], { offered: ["ask-1"] })).toBeUndefined();
    expect(
      settled([folderAsk()], { body: "Done.", offered: ["ask-1"] }),
    ).toEqual({ body: "Done." });
  });
});

describe("needsYouNotice", () => {
  const reply = { body: "The report is ready." };
  const waiting = { ...reply, card: { buttons: false, id: "ask-1" } };

  it("tells of a card, and nothing of a chat that finished", () => {
    expect(needsYouNotice({ notice: waiting, status: "waiting" })).toBe(
      waiting,
    );
    expect(needsYouNotice({ notice: reply, status: "idle" })).toBeUndefined();
  });

  it("tells of a question the reply asks in its words", () => {
    const asks = { ...reply, asksInWords: true as const };
    expect(needsYouNotice({ notice: asks, status: "idle" })).toBe(asks);
  });

  it("says nothing more of a card a notification told of already", () => {
    expect(
      needsYouNotice({ notice: reply, status: "waiting" }),
    ).toBeUndefined();
  });

  it.each(["failed", "limited"] as const)(
    "tells of a %s chat, even one that said nothing",
    (status) => {
      expect(needsYouNotice({ notice: undefined, status })).toEqual({
        body: "Stopped before it finished",
      });
    },
  );
});

describe("cardsAtRest", () => {
  it("reads a question this computer’s turn still holds as let go", () => {
    const held = questionAsk({ answerable: false, held: true });
    expect(cardToAnswer(cardsAtRest([held]))?.id).toBe("ask-1");
  });

  it("leaves another computer’s held question held", () => {
    const held = questionAsk({ answerable: false, held: true, here: false });
    expect(cardToAnswer(cardsAtRest([held]))).toBeUndefined();
  });
});

const CHAT = ChatIdSchema.parse("2026-12-23-flights");

/** The notifications' reader of what the workspace tells main, started afresh. */
function startReader({
  hasPhone = false,
  onFinished = () => undefined,
}: { hasPhone?: boolean; onFinished?: () => void } = {}) {
  return startAgentCompletionNotifications({
    canRevealChat: () => true,
    deviceId: newDeviceId(),
    onFinished,
    revealChat: () => undefined,
    whenOtherDevice: () => Promise.resolve(hasPhone),
    whenPhone: () => Promise.resolve(hasPhone),
  });
}

type Settled = Extract<AgentNews, { type: "chatSettled" }>;
/** What the workspace says of the Flights chat settling. */
const settled = (change: Partial<Settled> = {}): Settled => ({
  asks: [],
  askedByPhone: false,
  chatId: CHAT,
  lastWords: "Two flights fit.",
  scheduledRun: false,
  status: "idle",
  title: "Flights",
  type: "chatSettled",
  ...change,
});

describe("what the workspace tells of a chat", () => {
  beforeEach(() => {
    electron.asked = 0;
    electron.shown = [];
    electron.inFront = false;
    electron.mode = "unfocused";
    replies.questionOf = () => Promise.resolve(undefined);
    replies.runNews = () => Promise.resolve({ hasNews: true });
    replies.titleNow = undefined;
    screen.hasChat = false;
  });

  /** Tells the reader of a chat settling, and waits for its notification, which the reader does not. */
  async function tellSettled(
    reader: ReturnType<typeof startReader>,
    change?: Partial<Settled>,
  ) {
    await reader.news?.(settled(change));
    await setImmediate();
  }

  const STOPPED = "Scheduled run stopped before it finished";
  /** What the workspace says of a scheduled run of the Flights chat that stopped short. */
  const stopped = (
    ended: "notStarted" | "stalled",
    refusal?: "usage",
  ): AgentNews => ({
    chatId: CHAT,
    ended,
    ...(refusal && { refusal }),
    type: "scheduledRunEnded",
  });
  async function tellStopped(
    reader: ReturnType<typeof startReader>,
    ended: "notStarted" | "stalled",
  ) {
    await reader.news?.(stopped(ended));
    await setImmediate();
  }

  it("notifies of a settled chat from the news and what its reply asks, reading nothing more of it but its title", async () => {
    const onFinished = vi.fn();
    await tellSettled(startReader({ onFinished }));
    expect(electron.shown).toEqual(["Flights: Two flights fit."]);
    expect(onFinished).toHaveBeenCalledOnce();
    expect(electron.asked).toBe(0);
  });

  it("shows the title a chat was given while its reply was checked", async () => {
    replies.questionOf = () => {
      replies.titleNow = "Flights to Lisbon in May";
      return Promise.resolve(undefined);
    };
    await tellSettled(startReader(), { title: "find me a cheap" });
    expect(electron.shown).toEqual([
      "Flights to Lisbon in May: Two flights fit.",
    ]);
  });

  it.each([
    [{ lastWords: "Two flights fit." }, "Chat finished: Two flights fit."],
    [
      { lastWords: undefined, status: "failed" },
      "A chat needs you: Stopped before it finished",
    ],
  ] as const)(
    "titles a chat with no title it can read",
    async (change, shown) => {
      electron.mode =
        change.lastWords === undefined ? "needs-you" : "unfocused";
      await tellSettled(startReader(), { ...change, title: undefined });
      expect(electron.shown).toEqual([shown]);
    },
  );

  it.each([
    ["closed", "Instrument is closed on Nora’s iMac"],
    ["asleep", "Nora’s iMac is asleep"],
  ] as const)(
    "says which computer missed a run while it was %s, with the app in front too",
    async (away, why) => {
      electron.inFront = true;
      replies.titleNow = "Flights";
      await startReader().news?.({
        away,
        chatId: CHAT,
        computer: "Nora’s iMac",
        type: "scheduledRunMissed",
      });
      await setImmediate();
      expect(electron.shown).toEqual([`Flights didn’t run: ${why}`]);
    },
  );

  it("says nothing of a chat the person stopped", async () => {
    const onFinished = vi.fn();
    await tellSettled(startReader({ onFinished }), { by: "person" });
    expect(electron.shown).toEqual([]);
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("notifies of a scheduled run with the app in front, and of no other chat", async () => {
    electron.inFront = true;
    const reader = startReader();
    await tellSettled(reader);
    expect(electron.shown).toEqual([]);
    await tellSettled(reader, { scheduledRun: true });
    expect(electron.shown).toEqual(["Flights: Two flights fit."]);
  });

  it.each([
    { hasNews: true, mode: "needs-you", tells: true },
    { hasNews: undefined, mode: "needs-you", tells: false },
    { hasNews: false, mode: "needs-you", tells: false },
    { hasNews: false, mode: "unfocused", tells: false },
    { hasNews: undefined, mode: "unfocused", tells: true },
    { hasNews: false, mode: "always", tells: true },
  ] as const)(
    "tells of a scheduled run whose news is $hasNews under $mode: $tells",
    async ({ hasNews, mode, tells }) => {
      electron.mode = mode;
      replies.runNews = () => Promise.resolve({ hasNews });
      await tellSettled(startReader(), { scheduledRun: true });
      expect(electron.shown).toEqual(
        tells ? ["Flights: Two flights fit."] : [],
      );
    },
  );

  it("tells of a scheduled run whose check can't be read, where only news gets through", async () => {
    electron.mode = "needs-you";
    replies.runNews = () => Promise.reject(new Error("The host ended"));
    await tellSettled(startReader(), { scheduledRun: true });
    expect(electron.shown).toEqual(["Flights: Two flights fit."]);
  });

  it.each([
    { mode: "always", status: "idle" },
    { mode: "needs-you", status: "failed" },
  ] as const)(
    "says nothing here or on the phone of a scheduled run that stopped short and is nudged on, under $mode, until it ends",
    async ({ mode, status }) => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
        electron.idleState = "active";
      });
      electron.mode = mode;
      phone.saved = [];
      kept.chat = { status, unread: true };
      electron.idleState = "locked";
      const reader = startReader({ hasPhone: true });
      await vi.advanceTimersByTimeAsync(0);
      replies.runNews = () => Promise.resolve({ stoppedShort: true });
      await tellSettled(reader, { scheduledRun: true, status });
      await vi.advanceTimersByTimeAsync(ms("16 seconds"));
      expect({ here: electron.shown, phone: phone.saved }).toEqual({
        here: [],
        phone: [],
      });

      replies.runNews = () => Promise.resolve({ hasNews: true });
      await tellSettled(reader, { scheduledRun: true, status: "idle" });
      expect(electron.shown).toEqual(["Flights: Two flights fit."]);
    },
  );

  it("leads with what a scheduled run asks", async () => {
    replies.runNews = () =>
      Promise.resolve({ hasNews: true, question: "Book the 9 AM one?" });
    await tellSettled(startReader(), { scheduledRun: true });
    expect(electron.shown).toHaveLength(1);
    expect(electron.shown[0]).toMatch(/Flights: Book the 9 AM one\?/);
  });

  it("tells of a scheduled run that stopped short with the app in front", async () => {
    electron.inFront = true;
    replies.titleNow = "Flights";
    await tellStopped(startReader(), "stalled");
    expect(electron.shown).toEqual([`Flights: ${STOPPED}`]);
  });

  it("names what refused a scheduled run, in place of its chat's settling", async () => {
    electron.mode = "needs-you";
    replies.titleNow = "Flights";
    const reader = startReader();
    replies.runNews = async () => {
      await reader.news?.(stopped("stalled", "usage"));
      return {};
    };
    await tellSettled(reader, {
      lastWords: undefined,
      scheduledRun: true,
      status: "limited",
    });
    expect(electron.shown).toEqual([
      "Flights: Scheduled run stopped: usage limit reached",
    ]);
  });

  it("tells of a scheduled run that stopped short once, over the words its last turn ended on", async () => {
    replies.titleNow = "Flights";
    const reader = startReader();
    // The run ends once its check answers, which its settling waits for too.
    replies.runNews = async () => {
      await reader.news?.(stopped("stalled"));
      return {};
    };
    await tellSettled(reader, { scheduledRun: true });
    expect(electron.shown).toEqual([`Flights: ${STOPPED}`]);
    // The next run's is its own.
    replies.runNews = () => Promise.resolve({ hasNews: true });
    await tellSettled(reader, { scheduledRun: true });
    expect(electron.shown).toHaveLength(2);
  });

  it("leaves a run that could not start to its chat's settling where only chats that need the person are told of", async () => {
    electron.mode = "needs-you";
    replies.titleNow = "Flights";
    const reader = startReader();
    replies.runNews = async () => {
      await reader.news?.(stopped("notStarted"));
      return {};
    };
    await tellSettled(reader, {
      lastWords: undefined,
      scheduledRun: true,
      status: "failed",
    });
    expect(electron.shown).toEqual(["Flights: Stopped before it finished"]);
  });

  it("tells the phone of a scheduled run that stopped short once they are away", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
      electron.idleState = "active";
    });
    replies.titleNow = "Flights";
    kept.chat = { status: "failed", unread: true };
    phone.saved = [];
    electron.idleState = "locked";
    const reader = startReader({ hasPhone: true });
    await vi.advanceTimersByTimeAsync(0);
    await reader.news?.(stopped("stalled"));
    await vi.advanceTimersByTimeAsync(ms("16 seconds"));
    expect(phone.saved).toEqual([
      { body: STOPPED, kind: "needs-you", title: "Flights" },
    ]);
  });

  it("says nothing of a chat the person came to while its reply was checked", async () => {
    replies.runNews = () => {
      screen.hasChat = true;
      return Promise.resolve({ hasNews: true });
    };
    const reader = startReader();
    await tellSettled(reader, { scheduledRun: true });
    expect(electron.shown).toEqual([]);
    // In front as the run ended, they are still told, as with the app in front.
    await tellSettled(reader, { scheduledRun: true });
    expect(electron.shown).toHaveLength(1);
  });

  it("leaves the reply to a phone's draft to the phone, but for a card to answer here, once", async () => {
    const reader = startReader();
    markTurnFromPhone(CHAT);
    await tellSettled(reader);
    expect(electron.shown).toEqual([]);
    markTurnFromPhone(CHAT);
    await tellSettled(reader, { asks: [questionAsk()] });
    expect(electron.shown).toHaveLength(1);
    // The mark was for the one turn.
    await tellSettled(reader);
    expect(electron.shown).toHaveLength(2);
  });

  it("tells of a task's card once, the chat's settling telling of its reply alone", async () => {
    const reader = startReader();
    const ask = folderAsk();
    await reader.news?.({
      ask,
      chatId: CHAT,
      title: "Flights",
      type: "taskAsked",
    });
    await tellSettled(reader, { asks: [ask] });
    expect(electron.shown).toEqual([
      "Flights: Can Instrument use “Documents”?",
      "Flights: Two flights fit.",
    ]);
    expect(electron.asked).toBe(0);
  });

  it("tells of a question asked in words where only chats that need the person are told of", async () => {
    electron.mode = "needs-you";
    const reader = startReader();
    await tellSettled(reader);
    expect(electron.shown).toEqual([]);
    replies.questionOf = () => Promise.resolve("Book the 9 AM one?");
    await tellSettled(reader);
    expect(electron.shown).toHaveLength(1);
    expect(electron.shown[0]).toContain("Book the 9 AM one?");
  });

  it("tells of one chat while the check of another's reply is out", async () => {
    replies.questionOf = (chatId) =>
      chatId === CHAT
        ? new Promise(() => undefined)
        : Promise.resolve(undefined);
    const reader = startReader();
    await tellSettled(reader);
    await tellSettled(reader, {
      chatId: ChatIdSchema.parse("weather"),
      lastWords: "No rain today.",
      title: "Weather",
    });
    expect(electron.shown).toEqual(["Weather: No rain today."]);
  });
});

describe("the phone's notice of a chat the host can't read", () => {
  /** Past the next look at the notices, every 15 seconds. */
  const nextLook = () => vi.advanceTimersByTimeAsync(ms("16 seconds"));
  const QUESTION = {
    body: "Which flight should I book?",
    kind: "needs-you",
    title: "Flights",
  };
  beforeEach(() => {
    vi.useFakeTimers();
    kept.asks = [questionAsk()];
    kept.chat = { status: "waiting", unread: true };
    replies.questionOf = () => Promise.resolve(undefined);
    phone.readsChats = true;
    phone.removed = [];
    phone.saved = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    phone.readsChats = true;
  });

  /** Tells of the Flights chat settling on a question a phone's message led to. */
  const ask = async () => {
    const reader = startReader({ hasPhone: true });
    await vi.advanceTimersByTimeAsync(0);
    await reader.news?.(settled({ askedByPhone: true, asks: [questionAsk()] }));
  };

  it("goes once the chat can be read", async () => {
    phone.readsChats = false;
    await ask();
    await nextLook();
    expect(phone.saved).toEqual([]);
    phone.readsChats = true;
    await nextLook();
    expect(phone.saved).toEqual([QUESTION]);
  });

  it("stays once sent", async () => {
    await ask();
    await vi.advanceTimersByTimeAsync(0);
    expect(phone.saved).toEqual([QUESTION]);
    phone.readsChats = false;
    await nextLook();
    expect(phone.removed).toEqual([]);
    // Answered, and found so by the next run of the host.
    phone.readsChats = true;
    kept.asks = [];
    await nextLook();
    expect(phone.removed).toHaveLength(1);
  });
});

describe("the notices this computer's file still has from the last run of the app", () => {
  it("are looked through again once the freshest of them is old", async () => {
    vi.useFakeTimers();
    try {
      startReader({ hasPhone: true });
      await vi.advanceTimersByTimeAsync(0);
      dropOldDeviceNotices.mockClear();
      await vi.advanceTimersByTimeAsync(NOTICE_FRESH_MS);
      expect(dropOldDeviceNotices).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

const cases: {
  expected: boolean;
  input: Parameters<typeof shouldShowAgentCompletionNotification>[0];
}[] = [
  {
    expected: true,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "unfocused",
    },
  },
  {
    expected: true,
    input: {
      canRevealChat: true,
      isAppWindowFocused: true,
      isSupported: true,
      mode: "always",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: true,
      isSupported: true,
      mode: "unfocused",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "never",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: false,
      isAppWindowFocused: false,
      isSupported: true,
      mode: "unfocused",
    },
  },
  {
    expected: false,
    input: {
      canRevealChat: true,
      isAppWindowFocused: false,
      isSupported: false,
      mode: "unfocused",
    },
  },
];

describe("a notice of another computer's chat", () => {
  const show = async (
    change: { at?: number; kind?: "done" | "needs-you" } = {},
    times = 1,
  ) => {
    startReader();
    const each = electron.followed.get(
      "the notices of the person's other computers",
    );
    const notice = {
      at: Date.now(),
      body: "No rain today.",
      chat: ChatIdSchema.parse("weather"),
      device: "dev_0THERC0M",
      kind: "done",
      scheduled: true,
      title: "Weather",
      ...change,
    };
    for (let time = 0; time < times; time += 1) {
      await each?.([notice]);
    }
    return electron.shown;
  };
  beforeEach(() => {
    electron.shown = [];
    electron.inFront = false;
    electron.idleState = "active";
    electron.mode = "unfocused";
  });

  it("shows once, however often the file is read", async () => {
    expect(await show({}, 3)).toEqual(["Weather: No rain today."]);
  });

  it("shows a scheduled run's with the app in front", async () => {
    electron.inFront = true;
    expect(await show()).toEqual(["Weather: No rain today."]);
  });

  it("stays quiet where they are not using this computer", async () => {
    electron.idleState = "locked";
    expect(await show()).toEqual([]);
  });

  it("stays quiet about one from before the app started", async () => {
    expect(await show({ at: Date.now() - 60_000 })).toEqual([]);
  });

  it("shows only a chat that needs them where the setting says so", async () => {
    electron.mode = "needs-you";
    expect(await show()).toEqual([]);
    expect(await show({ kind: "needs-you" })).toEqual([
      "Weather: No rain today.",
    ]);
  });
});

describe("a notice of another computer's scheduled run", () => {
  it.each([
    { hasNews: true, mode: "needs-you", tells: true },
    { hasNews: false, mode: "unfocused", tells: false },
    { hasNews: false, mode: "always", tells: true },
  ] as const)(
    "with news $hasNews shows under this computer's $mode: $tells",
    async ({ hasNews, mode, tells }) => {
      electron.shown = [];
      electron.idleState = "active";
      electron.mode = mode;
      startReader();
      await electron.followed.get(
        "the notices of the person's other computers",
      )?.([
        {
          at: Date.now(),
          body: "No rain today.",
          chat: ChatIdSchema.parse("weather"),
          device: "dev_0THERC0M",
          hasNews,
          kind: "done",
          scheduled: true,
          title: "Weather",
        },
      ]);
      expect(electron.shown).toHaveLength(tells ? 1 : 0);
    },
  );
});

describe("a notification the last quit kept", () => {
  const UNREAD = { status: "done", unread: true };
  const READ = { status: "done", unread: false };
  it.each([
    { chat: UNREAD, stands: true, when: "its chat is unread" },
    { chat: READ, stands: false, when: "its chat was read" },
    { chat: undefined, stands: false, when: "its chat is gone" },
    {
      asks: [folderAsk()],
      askId: "ask-1",
      chat: READ,
      stands: true,
      when: "its card is still open",
    },
    {
      askId: "ask-1",
      chat: UNREAD,
      stands: false,
      when: "its card was answered",
    },
    {
      chat: UNREAD,
      mode: "never" as const,
      stands: false,
      when: "notifications are off",
    },
    {
      chat: UNREAD,
      mode: "needs-you" as const,
      stands: false,
      when: "a finished chat is not to be told of",
    },
    {
      chat: { status: "failed", unread: true },
      mode: "needs-you" as const,
      stands: true,
      when: "only chats that need them are told of and its broke off",
    },
    {
      chat: UNREAD,
      mode: "needs-you" as const,
      needsYou: true,
      stands: true,
      when: "only chats that need them are told of and it said so",
    },
  ])(
    "stands: $stands when $when",
    async ({ asks = [], askId, chat, mode, needsYou = false, stands }) => {
      electron.mode = mode ?? "unfocused";
      kept.asks = asks;
      kept.chat = chat;
      startAgentCompletionNotifications({
        canRevealChat: () => true,
        deviceId: newDeviceId(),
        onFinished: () => undefined,
        revealChat: () => undefined,
        whenOtherDevice: () => Promise.resolve(false),
        whenPhone: () => Promise.resolve(false),
      });
      const one = { askId, chat: "2026-12-23-flights", needsYou };
      expect(await kept.stands?.(one)).toBe(stands);
    },
  );
});

describe("shouldShowAgentCompletionNotification", () => {
  it.each(cases)("returns $expected for $input", ({ expected, input }) => {
    expect(shouldShowAgentCompletionNotification(input)).toBe(expected);
  });
});

describe("cardToAnswer", () => {
  it("is the first card this computer can answer", () => {
    const elsewhere = folderAsk({ answerable: false, id: "ask-0" });
    expect(cardToAnswer([elsewhere, folderAsk()])?.id).toBe("ask-1");
  });

  it("is none when the chat waits on no card here", () => {
    expect(cardToAnswer([])).toBeUndefined();
    expect(cardToAnswer([folderAsk({ answerable: false })])).toBeUndefined();
  });
});

describe("phoneNotice", () => {
  it("tells of the card the chat waits on, and of its reply once it was told", () => {
    const asks = [folderAsk()];
    expect(phoneNotice({ asks, body: "Done.", told: new Set() })).toEqual({
      askId: "ask-1",
      body: "Can Instrument use “Documents”?",
      kind: "needs-you",
    });
    expect(
      phoneNotice({ asks, body: "Done.", told: new Set(["ask-1"]) }),
    ).toEqual({ body: "Done.", kind: "done" });
  });

  it("leads with what the reply asks, as a chat that needs them", () => {
    expect(
      phoneNotice({
        asks: [],
        body: "Two flights fit.",
        question: "Book the 9 AM one?",
        told: new Set(),
      }),
    ).toEqual({
      body: "Book the 9 AM one?\nTwo flights fit.",
      kind: "needs-you",
    });
  });

  it("tells nothing of a turn that said nothing and left no card", () => {
    expect(
      phoneNotice({ asks: [], body: undefined, told: new Set() }),
    ).toBeUndefined();
  });
});

/** A chat at work as the host says it. */
function chatAtWork(title: string): ChatAtWork {
  return { id: ChatIdSchema.parse(`2026-12-23-${title.toLowerCase()}`), title };
}

/** How the workspace stood, with `chats` at work and a scheduled run under way in the ones `scheduled` names. */
function standing(
  chats: ChatAtWork[],
  scheduled: ChatAtWork[] = [],
): KnownFacts {
  return {
    atWork: { chats, pages: [] },
    schedules: {
      any: scheduled.length > 0,
      here: scheduled.length > 0,
      underWay: scheduled.map(({ id }) => ({ chatId: id })),
      waiting: [],
    },
  };
}

describe("the turns a crash of the host cuts off", () => {
  beforeEach(() => {
    electron.inFront = false;
    electron.mode = "unfocused";
    electron.shown.length = 0;
  });

  /** What the notifications say once a run of the host that stood as `was` ends as `end`. */
  async function notifiedAfter(was: KnownFacts, end: { cutOff?: true }) {
    startReader().ended?.(was, {
      ...end,
      pid: 4242,
      reason: "crashed",
      run: 1,
    });
    // Whether the app is in front is asked first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return [...electron.shown];
  }

  it("tells of each chat at work once", async () => {
    expect(
      await notifiedAfter(
        standing([chatAtWork("Flights"), chatAtWork("Recipes")]),
        { cutOff: true },
      ),
    ).toEqual([
      "Flights: Interrupted when Instrument ran into a problem",
      "Recipes: Interrupted when Instrument ran into a problem",
    ]);
  });

  it("tells of nothing after the quit", async () => {
    expect(await notifiedAfter(standing([chatAtWork("Flights")]), {})).toEqual(
      [],
    );
  });

  it("tells of nothing with the app in front, but a scheduled run", async () => {
    electron.inFront = true;
    const daily = chatAtWork("Daily");
    expect(
      await notifiedAfter(standing([chatAtWork("Flights"), daily], [daily]), {
        cutOff: true,
      }),
    ).toEqual(["Daily: Interrupted when Instrument ran into a problem"]);
  });

  describe("of a phone's message", () => {
    const FLIGHTS = chatAtWork("Flights");
    const END = {
      cutOff: true,
      pid: 4242,
      reason: "crashed",
      run: 1,
    } as const;
    const NOTICE = {
      body: "Interrupted when Instrument ran into a problem",
      kind: "needs-you",
      title: "Flights",
    };
    const nextLook = () => vi.advanceTimersByTimeAsync(ms("16 seconds"));
    const cutOffNews = (askedByPhone: boolean): AgentNews => ({
      askedByPhone,
      at: new Date(Date.now() - ms("1 minute")),
      chatId: FLIGHTS.id,
      scheduledRun: false,
      title: "Flights",
      type: "turnCutOff",
    });
    const start = async () => {
      const reader = startReader({ hasPhone: true });
      await vi.advanceTimersByTimeAsync(0);
      return reader;
    };
    beforeEach(() => {
      vi.useFakeTimers();
      // As the next run reads the chat: no settling marked it unread.
      kept.chat = { status: "failed", unread: false, working: false };
      phone.removed = [];
      phone.saved = [];
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("tells the phone alone of a chat its draft had at work, until the chat goes on", async () => {
      const reader = await start();
      markTurnFromPhone(FLIGHTS.id);
      reader.ended?.(standing([FLIGHTS]), END);
      await nextLook();
      await reader.news?.(cutOffNews(false));
      await nextLook();
      expect(phone.saved).toEqual([NOTICE]);
      expect(phone.removed).toEqual([]);
      expect(electron.shown).toEqual([]);

      kept.chat = { status: "working", unread: false, working: true };
      await nextLook();
      expect(phone.removed).toHaveLength(1);
    });

    it("tells the phone alone of its draft's turn the next run finds, not said to be at work", async () => {
      const reader = await start();
      markTurnFromPhone(FLIGHTS.id);
      reader.ended?.(standing([]), END);
      // The draft is sent again on the next run, which finds it answered.
      unmarkTurnFromPhone(FLIGHTS.id);
      await reader.news?.(cutOffNews(false));
      await reader.news?.(cutOffNews(false));
      await nextLook();
      expect(phone.saved).toEqual([NOTICE]);
      expect(electron.shown).toEqual([]);
    });

    it("tells the phone once of a turn it asked this computer for, and this computer too", async () => {
      const reader = await start();
      reader.ended?.(standing([FLIGHTS]), END);
      await reader.news?.(cutOffNews(true));
      await reader.news?.(cutOffNews(true));
      await nextLook();
      expect(phone.saved).toEqual([NOTICE]);
      expect(electron.shown).toEqual([
        "Flights: Interrupted when Instrument ran into a problem",
      ]);
    });

    it("tells the phone nothing where the app ended the run", async () => {
      const reader = await start();
      const { cutOff: _cutOff, ...end } = END;
      markTurnFromPhone(FLIGHTS.id);
      reader.ended?.(standing([FLIGHTS]), end);
      await reader.news?.(cutOffNews(true));
      await nextLook();
      expect(phone.saved).toEqual([]);
    });
  });

  describe("found by the next run", () => {
    const END = { pid: 4242, reason: "crashed", run: 1 };
    const FLIGHTS = "Flights: Interrupted when Instrument ran into a problem";

    /** What the next run says of the Flights chat's turn, last seen to go on a minute before now. */
    const found = (
      change: Partial<Extract<AgentNews, { type: "turnCutOff" }>> = {},
    ): AgentNews => ({
      askedByPhone: false,
      at: new Date(Date.now() - ms("1 minute")),
      chatId: chatAtWork("Flights").id,
      scheduledRun: false,
      title: "Flights",
      type: "turnCutOff",
      ...change,
    });

    it("tells once of one not said to be at work, and of the chat's next", async () => {
      const reader = startReader();
      reader.ended?.(standing([]), { ...END, cutOff: true });
      const news = found();
      await reader.news?.(news);
      await reader.news?.(news);
      // A message behind the reply, found by a run after that.
      reader.ended?.(standing([]), { ...END, cutOff: true });
      await reader.news?.(found({ at: new Date(Date.now() - ms("1 second")) }));
      expect(electron.shown).toEqual([FLIGHTS]);

      await reader.news?.(found({ at: new Date(Date.now() + 1) }));
      expect(electron.shown).toEqual([FLIGHTS, FLIGHTS]);
    });

    it.each([
      {
        cutOff: true as const,
        shown: [FLIGHTS],
        was: standing([chatAtWork("Flights")]),
        when: "it was told of as the run ended",
      },
      {
        shown: [],
        was: standing([chatAtWork("Flights")]),
        when: "the app ended the run",
      },
      {
        cutOff: true as const,
        fromPhone: true,
        shown: [],
        was: standing([]),
        when: "a phone's draft started it",
      },
    ])("tells nothing more where $when", async (row) => {
      const reader = startReader();
      const { id } = chatAtWork("Flights");
      if (row.fromPhone) {
        markTurnFromPhone(id);
      }
      reader.ended?.(row.was, {
        ...END,
        ...(row.cutOff && { cutOff: row.cutOff }),
      });
      // The draft is sent again on the next run, which finds it answered.
      unmarkTurnFromPhone(id);
      await reader.news?.(found());
      expect(electron.shown).toEqual(row.shown);
    });

    it("tells of a scheduled run alone with the app in front", async () => {
      electron.inFront = true;
      const reader = startReader();
      await reader.news?.(found());
      expect(electron.shown).toEqual([]);
      await reader.news?.(
        found({
          chatId: chatAtWork("Daily").id,
          scheduledRun: true,
          title: "Daily",
        }),
      );
      expect(electron.shown).toEqual([
        "Daily: Interrupted when Instrument ran into a problem",
      ]);
    });
  });
});
