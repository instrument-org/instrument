import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import {
  createMockChatConfig,
  createStubBrowserConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { type AgentPages, browserTargetOf } from "../../types";
import { type TabHost } from "../tab-host";
import { tabsActedInBy } from "../tab-activity";
import {
  endOpensWith,
  notePageKept,
  openBlankPage,
  openTablessPage,
  whenPageKept,
} from "./open-tabless-page";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const browser = createStubBrowserConfig();
const workspace = recordingWorkspace();

const opened = vi.hoisted(() => [] as { id: string; session: string }[]);
vi.mock(import("./chat-tabs"), async (importOriginal) => ({
  ...(await importOriginal()),
  noteOpenedTab: (_chatId, id, session) => {
    opened.push({ id, session });
    return Promise.resolve();
  },
}));
vi.mock(import("./tab-cap"), async (importOriginal) => ({
  ...(await importOriginal()),
  closeTabsOverCap: () => Promise.resolve(),
}));

const chatId = ChatIdSchema.parse("2026-11-27-reports");
const url = "https://example.com/report";

type Opened = Awaited<ReturnType<AgentPages["open"]>>;

/** The app's pages as it answers for them, each open answered by the test. */
function appPages() {
  const asks: {
    answer: (opened: Opened) => void;
    page: Parameters<AgentPages["open"]>[0];
    signal: AbortSignal | undefined;
  }[] = [];
  const closed: string[] = [];
  const tabHost: TabHost = {
    pages: {
      close: (tabId) => {
        closed.push(tabId);
        return Promise.resolve();
      },
      open: (page, signal) =>
        new Promise((resolve, reject) => {
          asks.push({ answer: resolve, page, signal });
          signal?.addEventListener("abort", () => {
            reject(new Error("Aborted"));
          });
        }),
    },
    tabs: {
      act: ({ action }) => {
        if (action.kind === "close") {
          closed.push(action.tabId);
        }
        return Promise.resolve({ answer: {} });
      },
      read: () => Promise.resolve({ answer: {} }),
    },
  };
  return { asks, closed, tabHost };
}

beforeEach(() => {
  createMockChatConfig(chatId);
  opened.length = 0;
});

describe("a page a session opens with no tab", () => {
  it("is asked for with what it is for, and is a tab that session opened once it is up", async () => {
    const { asks, tabHost } = appPages();
    const sessionId = StoreId.newSessionId();

    const page = { browser, chatId, sessionId, tabHost, url, workspace };
    const first = openTablessPage(page);
    const second = openTablessPage(page);

    expect(asks.map((ask) => ask.page)).toEqual(
      [0, 1].map(() => ({
        address: url,
        by: { chatId, sessionId },
        downloadsTo: path.join(MOCK_WORKSPACE_DIRS.work, chatId, "downloads"),
        tabId: expect.any(String),
      })),
    );
    // Its session's before it loads, as what it opens meanwhile is.
    const [one, two] = asks.map((ask) => ask.page.tabId);
    expect(new Set(tabsActedInBy(sessionId))).toEqual(new Set([one, two]));
    expect(opened).toEqual([]);
    asks[1]?.answer({ address: url });
    asks[0]?.answer({ refused: "It would not open." });

    await expect(first).resolves.toEqual({ refused: "It would not open." });
    await expect(second).resolves.toMatchObject({ tabId: two });
    expect(opened).toEqual([{ id: two, session: sessionId }]);
    expect(tabsActedInBy(sessionId)).toEqual([two]);
  });

  it.each(["its own call", "its session's agent-browser command"])(
    "is taken back with %s, and closed where the app had kept it by then",
    async (ending) => {
      const { asks, closed, tabHost } = appPages();
      const sessionId = StoreId.newSessionId();
      const stop = new AbortController();
      const isCommand = ending !== "its own call";
      const finished = isCommand
        ? endOpensWith(sessionId, stop.signal)
        : undefined;
      const page = { browser, chatId, sessionId, tabHost, url, workspace };
      const came = openTablessPage({
        ...page,
        signal: isCommand ? undefined : stop.signal,
      });

      stop.abort(new Error("Stopped"));

      await expect(came).resolves.toHaveProperty("refused");
      expect(asks[0]?.signal?.aborted).toBe(true);
      expect(closed).toEqual([asks[0]?.page.tabId]);
      expect(opened).toEqual([]);
      finished?.();
      // The next command's opens are its own.
      void openTablessPage(page);
      expect(asks[1]?.signal?.aborted).toBe(false);
    },
  );
});

it("tells what waits for a blank page as the app keeps it, once it is a tab its session opened", async () => {
  const { asks, tabHost } = appPages();
  const by = { chatId, sessionId: StoreId.newSessionId() };
  const blank = openBlankPage({ ...by, tabHost });
  asks[0]?.answer({ address: "about:blank" });
  const page = await blank;
  const tabId = asks[0]!.page.tabId;
  expect(page).toEqual({ tabId, targetId: browserTargetOf(tabId) });
  expect(asks[0]?.page).not.toHaveProperty("address");
  expect(opened).toEqual([]);

  const kept = new Promise<void>((resolve) => {
    whenPageKept(tabId, resolve);
  });
  notePageKept({ browser, by, tabHost, tabId, workspace });
  await kept;

  expect(opened).toEqual([{ id: tabId, session: by.sessionId }]);
});
