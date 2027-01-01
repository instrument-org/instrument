import ms from "ms";
import path from "node:path";
import { isEqual } from "radashi";
import { afterEach, beforeAll, expect, it, onTestFinished, vi } from "vitest";

import { type WorkspaceRPCContext } from "../rpc/base";
import { publisher } from "../rpc/publisher";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { hostClientInProcess } from "../test/helpers/host-client-in-process";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { browserTargetOf } from "../types";
import { type AgentFacts } from "./agent-facts";
import { type AgentNews, tellApp, tellAppOnceListening } from "./agent-news";
import { recordAsk } from "./chat/asks";
import { chatById } from "./chat/chats";
import { sessionOfChat } from "./record-folders";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { noteConnection, resetConnectionDrops } from "./connection-drops";
import { startConnectionWait } from "./connection-wait";
import { setConnectionEnabled } from "./model-access/provider-connections";
import {
  draftsUnderWayIn,
  forgetDraft,
  noteDraftWritten,
} from "./drafts/under-way";
import { type AgentWord } from "./follow-agent";
import { loadModelPicks, modelPicks } from "./settings/model-picks";
import { recordChanged } from "./record-changes";
import { noteRunUnderWay } from "./schedule/runs-under-way";
import { forgetTab, noteTabCommand } from "./tab-activity";
import { startTellingAppOfChats } from "./tell-app-of-chats";
import { workspacePlaces } from "./workspace-places";
import { createMockServices } from "../test/helpers/mock-services";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

/** The sessions with a turn running. */
const alive = new Set<StoreId.Session>();

const workspace = recordingWorkspace({
  state: {
    sessionRefsByChatId: {
      get: (id) =>
        [...alive]
          .filter((sessionId) => sessionId === sessionOfChat(id))
          .map((sessionId) => ({
            getSnapshot: () => ({
              context: { sessionId, whenDone: [] },
              tags: new Set(["agent.alive"]),
            }),
          })),
    },
  },
});

beforeAll(async () => {
  await loadModelPicks(workspacePlaces());
  startTellingAppOfChats(createMockServices({ workspace }));
});

afterEach(() => {
  alive.clear();
  vi.restoreAllMocks();
});

/** What main hears from one opening of the stream, over a port. */
async function listen() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({ workspace }),
  };
  const stop = new AbortController();
  const words: AgentWord[] = [];
  const stream = await hostClientInProcess(context).internal.events.agent(
    undefined,
    { signal: stop.signal },
  );
  const ended = (async () => {
    try {
      for await (const word of stream) {
        words.push(word);
      }
    } catch {
      // Ended by the abort.
    }
  })();
  const close = async () => {
    stop.abort();
    await ended;
  };
  onTestFinished(close);
  return {
    close,
    facts: () =>
      words.flatMap((word): AgentFacts[] =>
        word.type === "facts" ? [word.facts] : [],
      ),
    news: () =>
      words.flatMap((word): AgentNews[] =>
        word.type === "news" ? [word.news] : [],
      ),
    words,
  };
}

/** A message of `role` in the session with these words, stored. */
async function said(
  sessionId: StoreId.Session,
  role: "assistant" | "user",
  text: string,
  more: { fromDraft?: string } = {},
) {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  const message = {
    id,
    metadata:
      role === "user"
        ? { ...metadata, ...more }
        : {
            ...metadata,
            finishReason: "stop",
            modelId: "test-model",
            providerId: "test-provider",
          },
    parts: [
      {
        metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
        text,
        type: "text",
      },
    ],
    role,
  } as SessionMessage.WithParts;
  const chatId = await chatFor(sessionId);
  (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  return id;
}

it("opens with the facts whole, and sends them again as they differ", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const page = browserTargetOf(StoreId.newTabId());
  noteTabCommand(
    browser,
    { tabId: page, targetId: page },
    { chatId, sessionId },
  );
  onTestFinished(() => {
    forgetTab(page);
  });
  alive.add(sessionId);

  const main = await listen();
  await expect.poll(() => main.facts().length).toBeGreaterThan(0);
  expect(main.words[0]).toMatchObject({
    facts: { atWork: { pages: [page] }, schedules: { underWay: [] } },
    type: "facts",
  });

  const next = browserTargetOf(StoreId.newTabId());
  onTestFinished(() => {
    forgetTab(next);
  });
  noteTabCommand(
    browser,
    { tabId: next, targetId: next },
    { chatId, sessionId },
  );
  await expect
    .poll(() => main.facts().at(-1)?.atWork.pages)
    .toEqual([page, next].toSorted());

  const over = noteRunUnderWay({ chatId, due: 5 });
  await expect
    .poll(() => main.facts().at(-1)?.schedules.underWay)
    .toEqual([{ chatId, due: 5 }]);
  over();

  // The turn's end is told before its session is gone.
  publisher.publish("session.done", { id: chatId, sessionId });
  alive.delete(sessionId);
  recordChanged(chatId, "agent");
  await expect
    .poll(() => main.facts().at(-1))
    .toMatchObject({ atWork: { pages: [] }, schedules: { underWay: [] } });

  recordChanged(chatId, "agent");
  tellApp({ chatId, ended: "waiting", type: "scheduledRunEnded" });
  await expect.poll(() => main.news().at(-1)?.type).toBe("scheduledRunEnded");
  // The chat's own facts are read apart and can still move them here, so what
  // holds is that none repeats the one before.
  const facts = main.facts();
  expect(facts.filter((one, at) => isEqual(one, facts[at - 1]))).toEqual([]);
});

it("says a chat at work is long offline, and back, with nothing else moving", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    resetConnectionDrops();
    vi.useRealTimers();
  });
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await said(sessionId, "user", "Compare the ferry times.");
  alive.add(sessionId);
  const main = await listen();
  const offline = () => {
    const chats = main.facts().at(-1)?.atWork.chats;
    return chats === undefined || chats === "not read"
      ? chats
      : chats.map((chat) => [chat.id, chat.offline]);
  };
  await expect.poll(offline).toEqual([[chatId, undefined]]);

  noteConnection(false);
  startConnectionWait(sessionId);
  vi.setSystemTime(Date.now() + ms("5 minutes"));
  // Its next try, which failed as the first did.
  startConnectionWait(sessionId);
  await expect.poll(offline).toEqual([[chatId, true]]);

  noteConnection(true);
  await expect.poll(offline).toEqual([[chatId, undefined]]);
});

it("sends the connections again as one of them, or the one new chats run on, changes", async () => {
  onTestFinished(async () => {
    await setConnectionEnabled("key-1", true);
    await modelPicks().change("chat-model", () => ({}));
  });
  const main = await listen();
  await expect
    .poll(() => main.facts().at(-1)?.connections)
    .toMatchObject({ disabled: [] });

  await setConnectionEnabled("key-1", false);
  await expect
    .poll(() => main.facts().at(-1)?.connections.disabled)
    .toEqual(["key-1"]);

  await modelPicks().change("chat-model", () => ({
    app: {
      model:
        "openai/gpt-5.5?provider=openrouter&providerConfigId=01J0000000000000000000000A",
    },
  }));
  await expect
    .poll(() => main.facts().at(-1)?.connections.newChatsRunOn?.id)
    .toBe("01J0000000000000000000000A");
});

it("keeps every piece of news for a reader that falls behind, in order", async () => {
  const chatId = await chatFor(StoreId.newSessionId());
  const main = await listen();
  const drafts = Array.from({ length: 300 }, (_, index) => `draft-${index}`);
  for (const draft of drafts) {
    tellApp({ chatId, draft, type: "messageTakenBack" });
  }

  await expect
    .poll(() =>
      main
        .news()
        .flatMap((each) =>
          each.type === "messageTakenBack" ? [each.draft] : [],
        ),
    )
    .toEqual(drafts);
});

it("tells of a draft written while nothing listened, and of its turn's end after it", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const messageId = await said(sessionId, "user", "Plan the garden beds.", {
    fromDraft: "garden",
  });
  noteDraftWritten("garden", chatId, { links: [], messageId, sessionId });
  onTestFinished(() => {
    forgetDraft("garden");
  });

  const main = await listen();
  publisher.publish("session.done", { id: chatId, sessionId });

  await expect
    .poll(() => main.news())
    .toEqual([
      {
        chatId,
        draft: { id: "garden" },
        links: [],
        messageId,
        type: "messageWritten",
      },
      { chatId, draftsAnswered: ["garden"], links: [], type: "turnEnded" },
    ]);
});

it("tells of a chat's own turn found cut off, by its title", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const at = new Date();
  const title = (await chatById(workspace, chatId))?.title;
  const main = await listen();
  // Of a task's session, or of a turn from before the launch.
  publisher.publish("sessions.cutOff", {
    at,
    id: chatId,
    sessionIds: [StoreId.newSessionId()],
  });
  publisher.publish("sessions.cutOff", {
    at,
    chatTurn: { at, scheduledRun: true },
    id: chatId,
    sessionIds: [sessionId],
  });

  await expect
    .poll(() => main.news())
    .toEqual([
      {
        askedByPhone: false,
        at,
        chatId,
        scheduledRun: true,
        title,
        type: "turnCutOff",
      },
    ]);
});

it("keeps what the app must hear until it listens, and tells it once however often it listens again", async () => {
  const chatId = await chatFor(StoreId.newSessionId());
  tellAppOnceListening({ chatId, draft: "kept", type: "messageTakenBack" });

  const drafts = (main: Awaited<ReturnType<typeof listen>>) =>
    main
      .news()
      .flatMap((each) =>
        each.type === "messageTakenBack" ? [each.draft] : [],
      );
  const main = await listen();
  await expect.poll(() => drafts(main)).toEqual(["kept"]);
  await main.close();

  const again = await listen();
  tellAppOnceListening({ chatId, draft: "later", type: "messageTakenBack" });
  await expect.poll(() => drafts(again)).toEqual(["later"]);
});

it("settles a draft whose turn ends while nothing listens", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const messageId = await said(sessionId, "user", "Plan the garden beds.", {
    fromDraft: "unheard",
  });
  noteDraftWritten("unheard", chatId, { links: [], messageId, sessionId });

  publisher.publish("session.done", { id: chatId, sessionId });

  await expect.poll(() => draftsUnderWayIn(chatId)).toEqual([]);
});

it("tells of a turn's end with the bare links of that turn's replies alone", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await said(sessionId, "user", "Draft the plan.");
  await said(sessionId, "assistant", "A draft: https://example.com/draft");
  await said(sessionId, "user", "Share it.");
  await said(sessionId, "assistant", "Up at https://example.com/plan now.");
  await said(
    sessionId,
    "assistant",
    "Again: https://example.com/plan, [the notes](https://example.com/notes)",
  );
  const main = await listen();

  publisher.publish("turn.endedElsewhere", { id: chatId, sessionId });

  await expect
    .poll(() => main.news())
    .toEqual([
      {
        chatId,
        draftsAnswered: [],
        links: ["https://example.com/plan"],
        type: "turnEnded",
      },
    ]);
});

it("tells of a settled chat with everything its notification says", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await said(sessionId, "user", "Is the report done?");
  await said(sessionId, "assistant", "It is in **Reports**. May I read it?");
  const askId = await recordAsk(
    { chatId, sessionId, signal: undefined },
    "folder",
    path.join(workspacePlaces().rootDir, "Reports"),
  );
  const main = await listen();
  const over = noteRunUnderWay({ chatId });

  publisher.publish("chat.settled", { id: chatId, sessionId });
  // The scheduler lets the run go as the chat settles.
  over();

  await expect.poll(() => main.news()).toHaveLength(1);
  const [told] = main.news();
  expect(told).toEqual({
    asks: [expect.objectContaining({ id: askId })],
    askedByPhone: false,
    chatId,
    lastWords: "It is in Reports. May I read it?",
    scheduledRun: true,
    status: "waiting",
    title: expect.any(String),
    type: "chatSettled",
  });
});

it("reads nothing of a chat the person's own Stop settled", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const main = await listen();
  const reads = vi.spyOn(ChatReads, "transcript");

  publisher.publish("chat.settled", { by: "person", id: chatId, sessionId });

  await expect
    .poll(() => main.news())
    .toEqual([
      {
        asks: [],
        askedByPhone: false,
        by: "person",
        chatId,
        scheduledRun: false,
        type: "chatSettled",
      },
    ]);
  // The chat list reads the chat again as it changes, not `promptly`.
  expect(reads).not.toHaveBeenCalledWith(
    expect.objectContaining({ promptly: true }),
  );
});

it("tells of a task's card while its chat works, and of no other card", async () => {
  const working = StoreId.newSessionId();
  const resting = StoreId.newSessionId();
  alive.add(working);
  const cardIn = async (sessionId: StoreId.Session) => {
    const id = await chatFor(sessionId);
    const askId = await recordAsk(
      { chatId: id, sessionId, signal: undefined },
      "folder",
      path.join(workspacePlaces().rootDir, "Reports"),
    );
    return { askId, id };
  };
  const own = await cardIn(working);
  const settled = await cardIn(resting);
  const main = await listen();

  publisher.publish("ask.opened", { ...own, byTask: false });
  publisher.publish("ask.opened", { ...settled, byTask: true });
  publisher.publish("ask.opened", { ...own, byTask: true });

  await expect.poll(() => main.news()).toHaveLength(1);
  expect(main.news()).toEqual([
    {
      ask: expect.objectContaining({ id: own.askId }),
      chatId: own.id,
      title: expect.any(String),
      type: "taskAsked",
    },
  ]);
});
