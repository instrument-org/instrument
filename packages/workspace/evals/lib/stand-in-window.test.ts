import { expect, it } from "vitest";

import { tabStanding } from "../../src/lib/capabilities/window";
import { actOnTabs } from "../../src/lib/chat/act-on-tabs";
import { readTabs } from "../../src/lib/chat/window-tab";
import { type TabHost } from "../../src/lib/tab-host";
import { createMockServices } from "../../src/test/helpers/mock-services";
import { createStubBrowserConfig } from "../../src/test/helpers/stub-browser-config";
import { ChatIdSchema } from "../../src/schemas/chat-id";
import { StoreId } from "../../src/schemas/store-id";
import { type SharedChrome } from "./shared-chrome";
import { createStandInWindow } from "./stand-in-window";
import { recordingWorkspace } from "../../src/test/helpers/recording-workspace";

const workspace = recordingWorkspace();

const chatId = ChatIdSchema.parse("2026-11-17-stand-in");
const browser = createStubBrowserConfig();
/** The window's tabs and the pages with no tab, as the test's window has them. */
const tabHost: TabHost = {};
const services = createMockServices({ browser, tabHost, workspace });

/** Stands a window in for the app's, with a page of the chat's in no tab at each address. */
function standIn(
  window: ReturnType<typeof createStandInWindow>,
  ...addresses: string[]
) {
  const pages = addresses.map((url) => ({ tabId: StoreId.newTabId(), url }));
  browser.getTargetAddress = (targetId) =>
    pages.find(({ tabId }) => tabId === targetId)?.url;
  tabHost.tablessPages = window.tablessPages;
  tabHost.tabs = window.agentTabs;
  for (const page of pages) {
    window.keepPage({ chatId, tabId: page.tabId });
  }
  return pages.map(({ tabId }) => tabId);
}

// What the agent is told about its own pages has to be what the app tells
// it: a new chat is alone in its group, a page given its tab waits behind
// the chat until the agent acts in it, and then comes up beside the chat, so
// a run never hears its page is in view when the app would say it is hidden.
it("keeps a new chat's page behind it until the agent acts in it, then shows it beside", async () => {
  const window = createStandInWindow(() => services);
  await window.lay(undefined);
  standIn(window);
  const opened = await actOnTabs({
    action: {
      kind: "open",
      show: false,
      target: { kind: "page", url: "https://example.com/" },
    },
    askedBy: chatId,
    group: chatId,
    tabHost,
  });
  const tabId = ("answer" in opened && opened.answer.tabId) || "";
  expect(await tabStanding({ chatId, tabHost, tabId, workspace }))
    .toMatchInlineSnapshot(`
    {
      "place": "hidden in the group's one side, behind you; it comes up beside you when you click or type in it",
      "shown": false,
    }
  `);
  await actOnTabs({
    action: { kind: "bringAcross", tabId },
    askedBy: chatId,
    group: chatId,
    tabHost,
  });
  expect(await tabStanding({ chatId, tabHost, tabId, workspace }))
    .toMatchInlineSnapshot(`
    {
      "place": "showing on the right side, beside you",
      "shown": true,
    }
  `);
});

it("gives a page with no tab on a handed-over file its tab beside the chat, as one tab", async () => {
  const window = createStandInWindow(() => services);
  await window.lay(undefined);
  const [page = ""] = standIn(window, "file:///work/chat/site/index.html");
  await expect(
    actOnTabs({
      action: { kind: "handOver", page, path: "site/index.html" },
      askedBy: chatId,
      group: chatId,
      tabHost,
    }),
  ).resolves.toEqual({ answer: { tabId: page } });
  expect(await tabStanding({ chatId, tabHost, tabId: page, workspace }))
    .toMatchInlineSnapshot(`
    {
      "place": "showing on the right side, beside you",
      "shown": true,
    }
  `);
});

it("leaves a page with no tab with none where its show is refused", async () => {
  const window = createStandInWindow(() => services);
  await window.lay({
    layout: {
      focused: 1,
      group: { id: "group_a" },
      sides: [
        {
          tabs: [
            {
              address: "instrument://chat/this",
              id: "tab_chat",
              isThisChat: true,
              isUp: true,
              kind: "chat",
              title: "",
            },
          ],
        },
        {
          tabs: [
            {
              address: "https://example.com/theirs",
              id: "tab_theirs",
              isUp: true,
              kind: "website",
              title: "",
            },
          ],
        },
      ],
    },
    movedIn: {},
    movedOut: {},
  });
  const [page = ""] = standIn(window, "https://example.com/");
  await expect(
    actOnTabs({
      action: { kind: "show", tabId: page },
      askedBy: chatId,
      group: chatId,
      tabHost,
    }),
  ).resolves.toEqual({ answer: { tabId: page, unshown: true } });
  expect(window.tablessPages.list()).toHaveLength(1);
  expect(
    await tabStanding({ chatId, tabHost, tabId: page, workspace }),
  ).toEqual({
    place: expect.stringContaining("no tab"),
    shown: false,
  });
});

// The app reads a page a chat's agent opened with no tab as one of its tabs
// (`readInMain`), so a task's page in no tab reads for the chat, and only
// for the chat whose agent opened it.
it("reads a page of the chat's with no tab, and refuses another chat's", async () => {
  const read: string[] = [];
  const chrome = {
    browser: (base) => base,
    close: () => undefined,
    cookieDomains: () => Promise.resolve([]),
    ensure: () => Promise.resolve(),
    evaluate: (id) => {
      read.push(id);
      return Promise.resolve({ fields: [], text: "Account settings" });
    },
    has: () => true,
    navigate: () => Promise.resolve(),
    pages: () => [],
    remove: () => Promise.resolve(),
  } satisfies SharedChrome;
  const window = createStandInWindow(() => services, chrome);
  await window.lay(undefined);
  const [tabId = ""] = standIn(window, "https://example.com/");
  await expect(
    readTabs({
      action: { kind: "read", tabId },
      askedBy: chatId,
      group: chatId,
      tabHost,
    }),
  ).resolves.toMatchObject({ answer: { text: "Account settings" } });
  const other = ChatIdSchema.parse("2026-11-17-other");
  await expect(
    readTabs({
      action: { kind: "read", tabId },
      askedBy: other,
      group: other,
      tabHost,
    }),
  ).resolves.toEqual({ refused: `no tab ${tabId} is open.` });
  expect(read).toEqual([tabId]);
});
