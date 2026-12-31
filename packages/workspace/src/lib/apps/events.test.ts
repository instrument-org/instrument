import { type WorkspaceAppsConfig } from "../../types";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { publisher } from "../../rpc/publisher";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { writeMessage } from "../../test/helpers/told-history";
import { ChatWrites } from "../chat-writes";
import { questionAnswerModelNote } from "../../model-text/notes/question-answer-model-text";
import { sessionOfChat } from "../record-folders";
import { openAsks } from "../chat/open-asks";
import { recordSignIn, waitInChat } from "../chat/asks";
import { driveAsks, driveOwedAsks, openSignInsOf } from "../chat/drive-asks";
import { chatDir } from "../record-folders";
import {
  ChatRecords,
  chatRecords,
  writingChatRecords,
} from "../records/chat-records";
import { newDeviceId } from "../records/device-id";
import { appEventOf } from "./changed";
import { type AppConnectionStatus, disconnectWholeApp } from "./connection";
import { startAppEvents } from "./events";
import { AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { beginPendingSignIn } from "./pending-sign-ins";
import { writeApp } from "./store";
import { type PreferenceReads } from "../settings/preference-reads";
import { createMockServices } from "../../test/helpers/mock-services";
import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { NO_MODELS } from "../../test/helpers/no-models";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

let preferences: PreferenceReads = PERSON_ALLOWS;

const workspace = recordingWorkspace();

const woken = vi.hoisted(() =>
  vi.fn(
    (
      _events: unknown,
      _ref: unknown,
      _chatId: string,
      _extra?: { notOnCard?: unknown; signIns?: unknown },
    ) => Promise.resolve(),
  ),
);

vi.mock(import("../chat/wake"), () => ({ wakeChatForApp: woken }));

/** Says the user answered the ask for Linear, the way the host app does. */
async function answer(event: "connected" | "declined" | "failed") {
  publisher.publish("app.event", { event, name: "Linear", slug: "linear" });
  await new Promise((resolve) => setTimeout(resolve, 10));
}

beforeAll(() => {
  // A subscriber for the file's life, as the workspace starts one.
  startAppEvents(
    createMockServices({
      models: NO_MODELS,
      get apps() {
        return apps;
      },
      get preferences() {
        return preferences;
      },
      workspace,
    }),
  );
});

describe("startAppEvents", () => {
  let lisbon: ChatId;
  let porto: ChatId;
  beforeEach(async () => {
    woken.mockClear();
    lisbon = (await chatWithCard({ apps: [["linear", "Linear"]] })).chatId;
    porto = (
      await chatWithCard({ apps: [["linear", "Linear"]], keepApps: true })
    ).chatId;
  });

  /** The chats of this test woken, in order. */
  const wokenChats = () =>
    woken.mock.calls
      .map(([, , chatId]) => chatId)
      .filter((chatId) => chatId === lisbon || chatId === porto)
      .toSorted((a, b) => (a === lisbon ? -1 : b === lisbon ? 1 : 0));

  it.each(["connected", "declined"] as const)(
    "wakes every chat that asked when %s, and closes their cards",
    async (event) => {
      await setStatus("linear", event);
      await answer(event);

      await vi.waitFor(() => expect(wokenChats()).toEqual([lisbon, porto]));
      expect(woken).toHaveBeenCalledWith(
        [expect.objectContaining({ event })],
        expect.anything(),
        lisbon,
        expect.objectContaining({ ask: expect.any(String) }),
      );
      expect(await openAsks(lisbon)).toEqual([]);
    },
  );

  it("keeps the cards after a failure, for the user to try again from one", async () => {
    await setStatus("linear", "failed");
    await answer("failed");

    await vi.waitFor(() => expect(wokenChats()).toEqual([lisbon, porto]));
    expect((await openAsks(lisbon)).map((ask) => ask.kind)).toEqual([
      "sign-in",
    ]);
  });

  // Asking again can't change macOS's answer, and the card says where to.
  it("wakes nobody when macOS refused it, and keeps the cards up as failed", async () => {
    await setStatus("linear", "failed");
    publisher.publish("app.event", {
      event: "failed",
      macosRefused: true,
      name: "Linear",
      slug: "linear",
    });

    await vi.waitFor(async () =>
      expect(
        await openSignInsOf(porto, { apps, models: NO_MODELS }),
      ).toMatchObject([{ slug: "linear", standing: "failed" }]),
    );
    expect(wokenChats()).toEqual([]);
    await setStatus("linear", "connected");
    await answer("connected");
    await vi.waitFor(() => expect(wokenChats()).toEqual([lisbon, porto]));
  });

  it("wakes nobody for an app no chat is waiting on", async () => {
    await setStatus("linear", "declined");
    await answer("declined");
    await vi.waitFor(() => expect(wokenChats()).toEqual([lisbon, porto]));
    woken.mockClear();

    await setStatus("linear", "connected");
    await answer("connected");

    expect(wokenChats()).toEqual([]);
  });
});

const GOOGLE = [
  ["drive", "Google Drive"],
  ["docs", "Google Docs"],
  ["gmail", "Gmail"],
] as const;

let chats = 0;
/** The chats this test made, whose wakes it reads; an earlier test's cards may still be up. */
let ours = new Set<ChatId>();

/** Writes the chat's own session with one card asking for every Google app, or for `apps`. */
async function chatWithCard({
  apps: asked = GOOGLE,
  keepApps = false,
  notAsked = [],
}: {
  apps?: readonly (readonly [string, string])[];
  /** Keeps the apps' folders and connections an earlier card in the test made. */
  keepApps?: boolean;
  /** Apps the call named that never reached the card, with why. */
  notAsked?: { message: string; slug: string }[];
} = {}): Promise<{
  chatId: ChatId;
  sessionId: StoreId.Session;
}> {
  const { chatId } = createMockChatConfig(
    ChatIdSchema.parse(`2026-10-27-google-${++chats}`),
  );
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    throw new Error("The mock chat has no session.");
  }
  if (!keepApps) {
    ours = new Set();
  }
  ours.add(chatId);
  await ChatWrites.startSession(chatId, {
    createdAt: new Date(),
    id: sessionId,
  });
  if (!keepApps) {
    apps = createMemoryAppsConfig();
  }
  for (const [slug, name] of asked) {
    await writeApp({
      guide: "",
      manifest: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: `https://${slug}.example.com/mcp`,
      },
      name,
      slug: AppSlugSchema.parse(slug),
    });
    await setStatus(slug, "needs-sign-in");
  }
  const at = new Date();
  const messageId = StoreId.newMessageId();
  const partId = StoreId.newPartId();
  await writeMessage(chatId, sessionId, "assistant", [
    {
      input: {
        reason: "So I can read your files, calendar and email.",
        slugs: [
          ...asked.map(([slug]) => slug),
          ...notAsked.map(({ slug }) => slug),
        ],
      },
      metadata: {
        createdAt: at,
        endedAt: at,
        id: partId,
        messageId,
        sessionId,
      },
      output: {
        apps: [
          ...asked.map(([slug, name]) => ({
            kind: "sign-in" as const,
            name,
            slug,
            state: "asked" as const,
          })),
          ...notAsked.map(({ message, slug }) => ({
            message,
            slug,
            state: "failure" as const,
          })),
        ],
      },
      state: "output-available",
      toolCallId: "call-1",
      type: "tool-connect_app",
    } satisfies SessionMessagePart.Type,
  ]);
  // What the call's own run records.
  await recordSignIn(
    apps,
    { chatId, messageId, partId, sessionId, signal: undefined },
    asked.map(([slug, name]) => ({ name, slug })),
    notAsked.length === 0
      ? undefined
      : notAsked.map(({ message, slug }) => ({ reason: message, slug })),
  );
  return { chatId, sessionId };
}

async function setStatus(
  slug: string,
  status: AppConnectionStatus,
  more: { connectedAt?: number } = {},
) {
  const was = await apps.connections.get(slug);
  await apps.connections.change(slug, () => ({
    ...was,
    ...(status === "connected" ? { account: "you@example.com" } : {}),
    ...more,
    status,
    updatedAt: Date.now(),
  }));
}

/** The user answers one row, the way the host app records and then says it. */
async function answerRow(
  slug: string,
  event: "connected" | "declined" | "failed",
) {
  await setStatus(slug, event);
  publisher.publish("app.event", await appEventOf(apps, slug, { event }));
  await new Promise((resolve) => setTimeout(resolve, 20));
}

/** What each wake carried: the events by app, and the card as it stood. */
function wakes() {
  return woken.mock.calls
    .filter(([, , chatId]) => ours.has(ChatIdSchema.parse(chatId)))
    .map(([events, , chatId, extra]) => ({
      chatId,
      events: (
        events as { account?: string; event: string; slug: string }[]
      ).map(
        ({ account, event, slug }) =>
          `${slug} ${event}${account === undefined ? "" : ` as ${account}`}`,
      ),
      ...(extra?.notOnCard === undefined ? {} : { notOnCard: extra.notOnCard }),
      signIns: extra?.signIns,
    }));
}

describe("a card asking for several apps", () => {
  beforeEach(() => {
    preferences = PERSON_ALLOWS;
    woken.mockClear();
  });

  it("holds the wake while an app on it is waiting, then wakes once with all of them", async () => {
    const { chatId } = await chatWithCard();

    await answerRow("drive", "connected");
    await answerRow("docs", "declined");
    expect(wakes()).toEqual([]);

    await answerRow("gmail", "connected");
    await vi.waitFor(() => expect(wakes()).not.toEqual([]));
    expect(wakes()).toEqual([
      {
        chatId,
        events: [
          "gmail connected as you@example.com",
          "drive connected as you@example.com",
          "docs declined",
        ],
        signIns: [
          {
            account: "you@example.com",
            name: "Google Drive",
            slug: "drive",
            standing: "connected",
          },
          { name: "Google Docs", slug: "docs", standing: "declined" },
          {
            account: "you@example.com",
            name: "Gmail",
            slug: "gmail",
            standing: "connected",
          },
        ],
      },
    ]);
    expect(await openAsks(chatId)).toEqual([]);
  });

  it("says of an app the directory leaves out that the chat may suggest it, while offers are on", async () => {
    const suggested = () =>
      woken.mock.calls.flatMap(([events]) =>
        (events as { slug: string; suggest?: true }[])
          .filter(({ suggest }) => suggest)
          .map(({ slug }) => slug),
      );
    const connectAll = async () => {
      await chatWithCard({
        apps: [
          ["seedbank", "Seedbank"],
          ["drive", "Google Drive"],
          ["kiln", "Kiln Club"],
        ],
      });
      for (const slug of ["seedbank", "drive", "kiln"]) {
        await answerRow(slug, "connected");
      }
      await vi.waitFor(() => expect(woken).toHaveBeenCalled());
    };
    await connectAll();
    expect(suggested()).toEqual(["kiln", "seedbank"]);

    woken.mockClear();
    preferences = { ...PERSON_ALLOWS, mayOfferFeedback: () => false };
    await connectAll();
    expect(suggested()).toEqual([]);
  });

  it("wakes once when Skip the rest declines several apps at once", async () => {
    await chatWithCard();
    await answerRow("drive", "connected");

    // Both records are written before either event is heard, as when the
    // card's button declines every row left in one go.
    await setStatus("docs", "declined");
    await setStatus("gmail", "declined");
    publisher.publish("app.event", {
      event: "declined",
      name: "docs",
      slug: "docs",
    });
    publisher.publish("app.event", {
      event: "declined",
      name: "gmail",
      slug: "gmail",
    });
    await vi.waitFor(() => expect(wakes()).not.toEqual([]));
    // Room for a second wake, which would be the bug.
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(wakes().map(({ events }) => events)).toEqual([
      ["docs declined", "drive connected as you@example.com", "gmail declined"],
    ]);
  });

  it("wakes at once for a sign-in that did not connect, with the card as it stands", async () => {
    const { chatId } = await chatWithCard();
    await answerRow("drive", "connected");

    await answerRow("docs", "failed");

    await vi.waitFor(() => expect(wakes()).not.toEqual([]));
    expect(wakes().map(({ events, signIns }) => ({ events, signIns }))).toEqual(
      [
        {
          events: ["docs failed"],
          signIns: [
            expect.objectContaining({ slug: "drive", standing: "connected" }),
            expect.objectContaining({ slug: "docs", standing: "failed" }),
            expect.objectContaining({ slug: "gmail", standing: "waiting" }),
          ],
        },
      ],
    );
    // The user can still try again from the card.
    expect((await openAsks(chatId)).map((ask) => ask.kind)).toEqual([
      "sign-in",
    ]);
  });

  it("tells a question's answer where the card stands while it is open", async () => {
    const { chatId } = await chatWithCard();
    await answerRow("drive", "connected");
    await answerRow("docs", "declined");

    const signIns = await openSignInsOf(chatId, { apps, models: NO_MODELS });

    expect(
      questionAnswerModelNote({
        answer: { replies: [{ picked: ["you@example.com"] }] },
        partId: StoreId.newPartId(),
        questions: ["Which Google account should I use?"],
        ...(signIns === undefined ? {} : { signIns }),
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user answered your question "Which Google account should I use?": you@example.com
      Your sign-in card still waits on the user: connected: Google Drive (drive) as you@example.com; skipped by the user: Google Docs (docs); not answered yet: Gmail (gmail). The card shows them the count. You are woken when every app on it is answered.
      </instrument-system-note>"
    `);

    await answerRow("gmail", "connected");
    expect(
      await openSignInsOf(chatId, { apps, models: NO_MODELS }),
    ).toBeUndefined();
  });

  it("wakes once more, with that one app, for a sign-in to a skipped app after the card settled", async () => {
    const { chatId } = await chatWithCard();
    await answerRow("drive", "connected");
    await answerRow("docs", "declined");
    await answerRow("gmail", "connected");
    await vi.waitFor(() => expect(wakes()).not.toEqual([]));
    woken.mockClear();

    // Sign in on the folded card's row for the skipped app.
    await waitInChat(apps, "docs", chatId);
    await answerRow("docs", "connected");

    await vi.waitFor(() =>
      expect(wakes()).toEqual([
        {
          chatId,
          events: ["docs connected as you@example.com"],
          signIns: undefined,
        },
      ]),
    );
    expect(await openAsks(chatId)).toEqual([]);
  });

  it("wakes the chat for a sign-in on a card the person already wrote past", async () => {
    const { chatId, sessionId } = await chatWithCard();
    await answerRow("drive", "connected");
    await answerRow("docs", "declined");
    // The person moves on before the last row, which leaves the card.
    await writeMessage(chatId, sessionId, "user", [
      { state: "done", text: "Never mind Gmail for now.", type: "text" },
    ]);
    expect(await openAsks(chatId)).toEqual([]);
    woken.mockClear();

    // Then signs in on that card's row after all.
    await waitInChat(apps, "gmail", chatId);
    await answerRow("gmail", "connected");

    await vi.waitFor(() =>
      expect(wakes()).toEqual([
        {
          chatId,
          events: ["gmail connected as you@example.com"],
          signIns: undefined,
        },
      ]),
    );
  });

  it("names the cookie sites of sign-ins made on the card, and none from before it asked", async () => {
    const { chatId } = await chatWithCard();
    const signIn = async (slug: string, updatedAt: number) => {
      await apps.connections.change(slug, () => ({
        signInCookieSites: [{ cookies: 7, site: `${slug}-other.example` }],
        status: "connected",
        updatedAt,
      }));
      publisher.publish("app.event", { event: "connected", name: slug, slug });
      await new Promise((resolve) => setTimeout(resolve, 20));
    };

    // Drive's record is one a sign-in wrote before the card asked.
    await signIn("drive", 1);
    await signIn("gmail", Date.now());
    await answerRow("docs", "declined");

    await vi.waitFor(() => expect(wakes()).not.toEqual([]));
    const [events] =
      woken.mock.calls.find(([, , woke]) => woke === chatId) ?? [];
    expect(
      (events as { signInCookieSites?: unknown; slug: string }[]).map(
        ({ signInCookieSites, slug }) => ({ signInCookieSites, slug }),
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "signInCookieSites": undefined,
          "slug": "docs",
        },
        {
          "signInCookieSites": undefined,
          "slug": "drive",
        },
        {
          "signInCookieSites": [
            {
              "cookies": 7,
              "site": "gmail-other.example",
            },
          ],
          "slug": "gmail",
        },
      ]
    `);
  });

  it("names the apps its call could not ask for in the settling note", async () => {
    const reason =
      'No app is "sheets": no APP.md in Apps/ gives that as its id.';
    await chatWithCard({ notAsked: [{ message: reason, slug: "sheets" }] });

    await answerRow("drive", "connected");
    await answerRow("docs", "declined");
    expect(wakes()).toEqual([]);
    await answerRow("gmail", "connected");

    await vi.waitFor(() => expect(wakes()).not.toEqual([]));
    expect(wakes()).toEqual([
      expect.objectContaining({ notOnCard: [{ reason, slug: "sheets" }] }),
    ]);
  });
});

// Every device writes its own logs into one synced folder; here the other
// device is a `ChatRecords` of its own over the same chats folder.
describe("Not now from another computer", () => {
  const made: ChatRecords[] = [];
  afterEach(async () => {
    await Promise.all(made.splice(0).map((records) => records.dispose()));
  });

  it("turns the card down on the computer that asked, and wakes the chat once", async () => {
    woken.mockClear();
    const { chatId, sessionId } = await chatWithCard();
    await answerRow("drive", "connected");
    woken.mockClear();
    const phone = new ChatRecords({
      app: "0.0.0-test",
      device: newDeviceId(),
      dirOf: chatDir,
      fsync: false,
    });
    made.push(phone);
    const owner = writingChatRecords();
    if (!owner) {
      throw new Error("expected the test's records in place");
    }
    await phone.catchUp(chatId);
    // Its page is open on this computer, where it would lapse later.
    const docsSignIn = beginPendingSignIn("docs");
    const [card] = await openAsks(chatId);
    await phone.answer(chatId, sessionId, {
      ask: card?.id ?? "",
      given: { decision: "declined", kind: "sign-in" },
    });

    await owner.catchUp(chatId);
    await driveAsks(
      chatId,
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(docsSignIn.over.aborted).toBe(true);
    expect((await apps.connections.get("docs"))?.status).toBe("declined");
    expect((await apps.connections.get("gmail"))?.status).toBe("declined");
    expect(
      wakes()
        .filter((wake) => wake.chatId === chatId)
        .map(({ events }) => events.toSorted()),
    ).toEqual([
      ["docs declined", "drive connected as you@example.com", "gmail declined"],
    ]);
    expect(await openAsks(chatId)).toEqual([]);
  });

  it("settles a card with a sign-in that failed, and leaves an app that just connected", async () => {
    const { chatId, sessionId } = await chatWithCard();
    await answerRow("drive", "failed");
    // The failed row wakes the chat on its own; on a slow machine that wake
    // can land after the fixed wait, so wait for it before counting.
    await vi.waitFor(() => {
      expect(
        wakes().some(
          (wake) =>
            wake.chatId === chatId && wake.events.includes("drive failed"),
        ),
      ).toBe(true);
    });
    // Connected on this computer since the card's rows were last written.
    await setStatus("gmail", "connected");
    woken.mockClear();
    const phone = new ChatRecords({
      app: "0.0.0-test",
      device: newDeviceId(),
      dirOf: chatDir,
      fsync: false,
    });
    made.push(phone);
    const owner = writingChatRecords();
    if (!owner) {
      throw new Error("expected the test's records in place");
    }
    await phone.catchUp(chatId);
    const [card] = await openAsks(chatId);
    await phone.answer(chatId, sessionId, {
      ask: card?.id ?? "",
      given: { decision: "declined", kind: "sign-in" },
    });
    await owner.catchUp(chatId);
    let writes = 0;
    const stop = publisher.subscribe("record.changed", ({ id, kind }) => {
      if (id === chatId && kind === "session") {
        writes++;
      }
    });

    try {
      await driveAsks(
        chatId,
        createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    } finally {
      stop();
    }

    expect((await apps.connections.get("drive"))?.status).toBe("declined");
    expect((await apps.connections.get("gmail"))?.status).toBe("connected");
    expect(await openAsks(chatId)).toEqual([]);
    expect(wakes().filter((wake) => wake.chatId === chatId)).toHaveLength(1);
    expect(writes).toBeLessThan(8);
  });
});

describe("a sign-in whose app was saved as connected with its event never told", () => {
  it("settles its card aloud where the person connects as the launch's pass reads it", async () => {
    woken.mockClear();
    const { chatId } = await chatWithCard({ apps: [["linear", "Linear"]] });
    const launched = vi
      .spyOn(chatRecords(), "launchedAt", "get")
      .mockReturnValue(new Date(Date.now() - 1000));
    const { get } = apps.connections;
    const reads = vi
      .spyOn(apps.connections, "get")
      .mockImplementationOnce(async (slug) => {
        const before = await get(slug);
        await setStatus("linear", "connected", { connectedAt: Date.now() });
        return before;
      });
    onTestFinished(() => {
      launched.mockRestore();
      reads.mockRestore();
    });
    const services = createMockServices({
      apps,
      models: NO_MODELS,
      preferences,
      workspace,
    });

    await driveOwedAsks(services);
    // What the pass left open, its event or the next pass settles.
    await driveOwedAsks(services);

    expect(
      woken.mock.calls
        .filter((call) => call[2] === chatId)
        .map(([, , , how]) => how),
    ).toEqual([expect.objectContaining({ quiet: false })]);
  });

  it.each([
    { quiet: true, settles: "quietly at the launch after a quit", since: 1000 },
    { quiet: false, settles: "aloud where the app stayed open", since: -1000 },
  ])("settles its card $settles", async ({ quiet, since }) => {
    woken.mockClear();
    const { chatId } = await chatWithCard({ apps: [["linear", "Linear"]] });
    const connectedAt = Date.now();
    await setStatus("linear", "connected", { connectedAt });
    const launched = vi
      .spyOn(chatRecords(), "launchedAt", "get")
      .mockReturnValue(new Date(connectedAt + since));
    onTestFinished(() => {
      launched.mockRestore();
    });

    await driveOwedAsks(
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );

    expect(await openAsks(chatId)).toEqual([]);
    expect(
      woken.mock.calls
        .filter(([, , woke]) => woke === chatId)
        .map(([events, , , extra]) => [events, extra]),
    ).toEqual([
      [
        [expect.objectContaining({ event: "connected", slug: "linear" })],
        expect.objectContaining({ quiet }),
      ],
    ]);
  });
});

describe("a card's row asking for X's Grok plan", () => {
  const made: ChatRecords[] = [];
  afterEach(async () => {
    await Promise.all(made.splice(0).map((records) => records.dispose()));
  });

  /** A chat whose card asks for the Grok plan X searches on, with X's site seen signed in. */
  async function chatAskingForPlan() {
    const { chatId, sessionId } = await chatWithCard({
      apps: [["linear", "Linear"]],
    });
    await writeApp({
      guide: "",
      manifest: { type: "web", url: "https://x.com" },
      name: "X",
      slug: AppSlugSchema.parse("x"),
    });
    await setStatus("x", "connected");
    await recordSignIn(
      apps,
      {
        chatId,
        messageId: StoreId.newMessageId(),
        partId: StoreId.newPartId(),
        sessionId,
        signal: undefined,
      },
      [{ name: "X", plan: "grok", slug: "x" }],
      undefined,
    );
    // Only the plan's card is left waiting.
    await answerRow("linear", "connected");
    woken.mockClear();
    return { chatId, sessionId };
  }

  /** What the chat was woken with about X. */
  const xEvents = (chatId: ChatId) =>
    woken.mock.calls
      .filter(([, , woke]) => woke === chatId)
      .flatMap(([events]) =>
        (events as { event: string; plan?: string; slug: string }[]).filter(
          (event) => event.slug === "x",
        ),
      )
      .map(({ event, plan, slug }) => ({ event, plan, slug }));

  it("turns the plan down on the card, and leaves X's site as it was", async () => {
    const { chatId } = await chatAskingForPlan();

    publisher.publish("app.event", {
      event: "declined",
      name: "X",
      plan: "grok",
      slug: "x",
    });
    // The card settles before the chat is woken with it.
    await vi.waitFor(() => {
      expect(xEvents(chatId)).toEqual([
        { event: "declined", plan: "grok", slug: "x" },
      ]);
    });

    expect(await openAsks(chatId)).toEqual([]);
    expect((await apps.connections.get("x"))?.status).toBe("connected");
  });

  it("waits again for the plan signed in from the folded card's row", async () => {
    const { chatId } = await chatAskingForPlan();
    publisher.publish("app.event", {
      event: "declined",
      name: "X",
      plan: "grok",
      slug: "x",
    });
    await vi.waitFor(async () => {
      expect(await openAsks(chatId)).toEqual([]);
    });

    // A sign-in to X's site is no answer to the plan's row.
    await waitInChat(apps, "x", chatId);
    expect(await openAsks(chatId)).toEqual([]);
    await waitInChat(apps, "x", chatId, { plan: "grok" });
    expect(await openAsks(chatId)).toEqual([
      expect.objectContaining({
        apps: [{ name: "X", plan: "grok", slug: "x", standing: "waiting" }],
      }),
    ]);
  });

  it("takes Not now from another computer as the plan turned down, and leaves X's site", async () => {
    const { chatId, sessionId } = await chatAskingForPlan();
    const phone = new ChatRecords({
      app: "0.0.0-test",
      device: newDeviceId(),
      dirOf: chatDir,
      fsync: false,
    });
    made.push(phone);
    const owner = writingChatRecords();
    if (!owner) {
      throw new Error("expected the test's records in place");
    }
    await phone.catchUp(chatId);
    const [card] = await openAsks(chatId);
    await phone.answer(chatId, sessionId, {
      ask: card?.id ?? "",
      given: { decision: "declined", kind: "sign-in" },
    });

    await owner.catchUp(chatId);
    await driveAsks(
      chatId,
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect((await apps.connections.get("x"))?.status).toBe("connected");
    expect(await openAsks(chatId)).toEqual([]);
    expect(xEvents(chatId)).toEqual([
      { event: "declined", plan: "grok", slug: "x" },
    ]);
  });
});

describe("a card's row asking for an app's saved key to go further", () => {
  const OWN = "https://api.shelfmark.example";
  const UPLOADS = "https://uploads.shelfmark.example";
  const FILES = "https://files.shelfmark.example";
  const made: ChatRecords[] = [];
  afterEach(async () => {
    await Promise.all(made.splice(0).map((records) => records.dispose()));
  });

  /** A chat with a card up for each address, over an app connected by its key. */
  async function chatAskingFor(...addresses: string[]) {
    const { chatId, sessionId } = await chatWithCard({ apps: [] });
    apps = createMemoryAppsConfig({
      credentials: { shelfmark: { origin: OWN, value: "k3y" } },
    });
    await writeApp({
      guide: "GET /items",
      manifest: {
        auth: { kind: "bearer" },
        test: { path: "/me" },
        type: "api",
        url: OWN,
      },
      name: "Shelfmark",
      slug: AppSlugSchema.parse("shelfmark"),
    });
    await setStatus("shelfmark", "connected");
    for (const address of addresses) {
      await recordSignIn(
        apps,
        {
          chatId,
          messageId: StoreId.newMessageId(),
          partId: StoreId.newPartId(),
          sessionId,
          signal: undefined,
        },
        [{ hosts: [address], name: "Shelfmark", slug: "shelfmark" }],
        undefined,
      );
    }
    const connection = await apps.connections.get("shelfmark");
    woken.mockClear();
    return { chatId, connection, sessionId };
  }

  /** The user allows the address, the way the host app keeps it and then says it. */
  function allow(address: string) {
    apps = {
      ...apps,
      getCredentials: () =>
        Promise.resolve([{ hosts: [address], origin: OWN, value: "k3y" }]),
    };
  }

  const say = async (
    event: "connected" | "declined" | "failed",
    hosts?: string[],
  ) => {
    publisher.publish(
      "app.event",
      await appEventOf(apps, "shelfmark", { event, ...(hosts && { hosts }) }),
    );
  };

  const asked = async (chatId: ChatId) =>
    (await openAsks(chatId)).flatMap((ask) =>
      ask.kind === "sign-in"
        ? ask.apps.flatMap(({ hosts }) => hosts ?? [])
        : [],
    );

  const told = (chatId: ChatId) =>
    woken.mock.calls
      .filter(([, , woke]) => woke === chatId)
      .flatMap(([events]) => events);

  it("answers only the card for that address, with another up beside it", async () => {
    const { chatId } = await chatAskingFor(UPLOADS, FILES);
    expect(await asked(chatId)).toEqual([UPLOADS, FILES]);

    allow(UPLOADS);
    await say("connected", [UPLOADS]);

    await vi.waitFor(() => {
      expect(told(chatId)).toEqual([
        {
          event: "connected",
          hosts: [UPLOADS],
          name: "Shelfmark",
          slug: "shelfmark",
        },
      ]);
    });
    expect(await asked(chatId)).toEqual([FILES]);
  });

  it("turns the address down on the card, and leaves the app's connection as it was", async () => {
    const { chatId, connection } = await chatAskingFor(UPLOADS);

    // News of the app itself is no answer to the row.
    await say("failed");
    await say("connected");
    await driveAsks(
      chatId,
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );
    expect(await asked(chatId)).toEqual([UPLOADS]);

    await say("declined", [UPLOADS]);
    await vi.waitFor(() => {
      expect(told(chatId)).toEqual([
        expect.objectContaining({ event: "declined", hosts: [UPLOADS] }),
      ]);
    });
    expect(await asked(chatId)).toEqual([]);
    expect(await apps.connections.get("shelfmark")).toEqual(connection);

    // Allow, pressed later on the card left in the chat, is one it waits on.
    await waitInChat(apps, "shelfmark", chatId);
    expect(await asked(chatId)).toEqual([]);
    await waitInChat(apps, "shelfmark", chatId, { hosts: [UPLOADS] });
    expect(await asked(chatId)).toEqual([UPLOADS]);
  });

  it("takes Not now from another computer as the address turned down, with the app still connected", async () => {
    const { chatId, connection, sessionId } = await chatAskingFor(UPLOADS);
    const phone = new ChatRecords({
      app: "0.0.0-test",
      device: newDeviceId(),
      dirOf: chatDir,
      fsync: false,
    });
    made.push(phone);
    const owner = writingChatRecords();
    if (!owner) {
      throw new Error("expected the test's records in place");
    }
    await phone.catchUp(chatId);
    const [card] = await openAsks(chatId);
    await phone.answer(chatId, sessionId, {
      ask: card?.id ?? "",
      given: { decision: "declined", kind: "sign-in" },
    });

    await owner.catchUp(chatId);
    await driveAsks(
      chatId,
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );

    await vi.waitFor(() => {
      expect(told(chatId)).toEqual([
        expect.objectContaining({ event: "declined", hosts: [UPLOADS] }),
      ]);
    });
    expect(await asked(chatId)).toEqual([]);
    expect(await apps.connections.get("shelfmark")).toEqual({
      ...connection,
      declinedHosts: [UPLOADS],
    });
  });

  it.each([
    ["the app is disconnected", "disconnected"],
    ["the app is removed", "removed"],
  ] as const)("closes once %s, waking nobody", async (_, event) => {
    const { chatId } = await chatAskingFor(UPLOADS);

    await disconnectWholeApp(apps, "shelfmark", { event });

    await vi.waitFor(async () => {
      expect(await asked(chatId)).toEqual([]);
    });
    await driveAsks(
      chatId,
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );
    expect(told(chatId)).toEqual([]);
  });

  it("wakes the chat with the card's other apps once the last row left is the one that went", async () => {
    const { chatId, sessionId } = await chatAskingFor();
    await writeApp({
      guide: "",
      manifest: { type: "web", url: "https://linear.example.com" },
      name: "Linear",
      slug: AppSlugSchema.parse("linear"),
    });
    await setStatus("linear", "connected");
    await recordSignIn(
      apps,
      {
        chatId,
        messageId: StoreId.newMessageId(),
        partId: StoreId.newPartId(),
        sessionId,
        signal: undefined,
      },
      [
        { name: "Linear", slug: "linear" },
        { hosts: [UPLOADS], name: "Shelfmark", slug: "shelfmark" },
      ],
      undefined,
    );

    await disconnectWholeApp(apps, "shelfmark");

    await vi.waitFor(() => {
      expect(told(chatId)).toEqual([
        expect.objectContaining({ event: "connected", slug: "linear" }),
      ]);
    });
    expect(await openAsks(chatId)).toEqual([]);
  });

  it("leaves up the card of an app disconnected, whose sign-in it still offers", async () => {
    const { chatId, sessionId } = await chatAskingFor(UPLOADS);
    await setStatus("linear", "needs-sign-in");
    await recordSignIn(
      apps,
      {
        chatId,
        messageId: StoreId.newMessageId(),
        partId: StoreId.newPartId(),
        sessionId,
        signal: undefined,
      },
      [{ name: "Linear", slug: "linear" }],
      undefined,
    );

    await disconnectWholeApp(apps, "linear");
    // One at a time, so the first was dealt with once this one is.
    await disconnectWholeApp(apps, "shelfmark");

    await vi.waitFor(async () => {
      expect(await asked(chatId)).toEqual([]);
    });
    expect(await openAsks(chatId)).toMatchObject([
      { apps: [{ slug: "linear" }] },
    ]);
  });

  it("closes once the app whose API sends the key is disconnected whole", async () => {
    const { chatId, sessionId } = await chatAskingFor();
    await recordSignIn(
      apps,
      {
        chatId,
        messageId: StoreId.newMessageId(),
        partId: StoreId.newPartId(),
        sessionId,
        signal: undefined,
      },
      [{ hosts: [UPLOADS], name: "Shelfmark", slug: "shelfmark.api" }],
      undefined,
    );
    expect(await asked(chatId)).toEqual([UPLOADS]);

    await disconnectWholeApp(apps, "shelfmark");

    await vi.waitFor(async () => {
      expect(await asked(chatId)).toEqual([]);
    });
  });

  it("settles at the next launch once the key goes there, with the app gone before it said so", async () => {
    const { chatId } = await chatAskingFor(UPLOADS);
    allow(UPLOADS);

    await driveOwedAsks(
      createMockServices({ models: NO_MODELS, apps, preferences, workspace }),
    );

    expect(await asked(chatId)).toEqual([]);
    expect(told(chatId)).toEqual([
      expect.objectContaining({ event: "connected", hosts: [UPLOADS] }),
    ]);
  });
});
