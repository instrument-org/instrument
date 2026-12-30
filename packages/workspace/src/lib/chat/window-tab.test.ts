import os from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { NO_WINDOW_OPEN, type TabAsk } from "../../schemas/window-tab";
import { tabsAnswering } from "../../test/helpers/answer-tabs";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { createTablessPagesHost } from "../../test/helpers/tabless-pages-host";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { type BrowserConfig } from "../../types";
import { type TabHost } from "../tab-host";
import { chatPageTabs, chatTabs } from "./chat-page-tabs";
import { actOnTabs } from "./act-on-tabs";
import { readTabs } from "./window-tab";

const chatId = ChatIdSchema.parse("read-the-menu");
const tabId = StoreId.newTabId();

/** The page tabs the window lists for the chat. */
let listed: { id: string; title: string; url: string }[];
/** The asks that reached the app's tabs. */
let asked: TabAsk[];
let filesDir: string;
let tabHost: TabHost;
const browser: BrowserConfig = {
  ...createStubBrowserConfig(),
  getTargetAddress: () => "https://example.com/menu",
};

const resolved = vi.hoisted(() => ({ dir: "" }));
vi.mock("../resolve-workspace-file-path", () => ({
  resolveWorkspaceFilePaths: ({ filePaths }: { filePaths: string[] }) =>
    Promise.resolve(
      new Map(
        filePaths.map((each) => [
          each,
          each.startsWith("/not-ours")
            ? undefined
            : path.join(resolved.dir, each),
        ]),
      ),
    ),
}));
vi.mock(import("./page-downloads"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatDownloadsFolder: (chat) => path.join(chat, "downloads"),
}));
vi.mock(import("./file-version-history"), async (importOriginal) => ({
  ...(await importOriginal()),
  fileVersionHistory: ({ path: at }) =>
    Promise.resolve({
      file: path.join(resolved.dir, "report.html"),
      versions: [],
      viewing: {
        at: new Date(0),
        away: false,
        copy: at,
        hash: "1",
        kind: "reply",
        label: "",
        now: false,
        number: 1,
        size: 1,
      },
    }),
}));

beforeEach(() => {
  asked = [];
  listed = [];
  filesDir = path.join(os.tmpdir(), "window-tab");
  resolved.dir = filesDir;
  const { keep, tablessPages } = createTablessPagesHost(() =>
    createMockServices({ browser, tabHost, workspace: recordingWorkspace() }),
  );
  tabHost = {
    tablessPages,
    tabs: tabsAnswering((ask) => {
      asked.push(ask);
      return ask.action.kind === "list" ? { pages: listed } : {};
    }),
  };
  keep({ chatId, tabId });
});

it.each([
  {
    names: "a file",
    path: "notes.md",
    sent: { isFolder: false, name: "notes.md" },
  },
  {
    names: "a folder",
    path: "photos/",
    sent: { isFolder: true, name: "photos" },
  },
  {
    names: "a version the chat kept of a file",
    path: "Versions/report.html",
    sent: {
      isFolder: false,
      name: "Versions/report.html",
      versionOf: "report.html",
    },
  },
  { names: "nothing the chat reaches", path: "/not-ours.md", sent: undefined },
])(
  "sends where $names is with the ask to open it",
  async ({ path: named, sent }) => {
    await actOnTabs({
      action: {
        kind: "open",
        show: true,
        target: { kind: "path", path: named },
      },
      askedBy: chatId,
      group: chatId,
      tabHost,
    });

    expect(asked.map(({ file }) => file)).toEqual([
      sent && {
        isFolder: sent.isFolder,
        path: path.join(filesDir, sent.name),
        ...(sent.versionOf === undefined
          ? {}
          : { versionOf: path.join(filesDir, sent.versionOf) }),
      },
    ]);
  },
);

it("sends the session that opens a page, or puts one in a tab, and its chat's downloads folder, with the ask", async () => {
  const sessionId = StoreId.newSessionId();
  const asking = { askedBy: chatId, group: chatId, sessionId, tabHost };
  const target = { kind: "page", url: "https://example.com/menu.pdf" } as const;

  await actOnTabs({ ...asking, action: { kind: "open", show: true, target } });
  await actOnTabs({ ...asking, action: { kind: "replace", tabId, target } });
  await actOnTabs({ ...asking, action: { kind: "close", tabId } });

  const opensFor = {
    by: { chatId, sessionId },
    downloadsTo: path.join(chatId, "downloads"),
  };
  expect(asked.map((ask) => ask.opensFor)).toEqual([
    opensFor,
    opensFor,
    undefined,
  ]);
});

it("refuses an ask at once where the app has no tabs to ask of", async () => {
  const asking = { askedBy: chatId, group: chatId, tabHost: {} };

  await expect(
    actOnTabs({ ...asking, action: { kind: "close", tabId } }),
  ).resolves.toEqual({ refused: NO_WINDOW_OPEN });
  await expect(
    readTabs({ ...asking, action: { kind: "list" } }),
  ).resolves.toEqual({ refused: NO_WINDOW_OPEN });
});

it("lists the chat's page with no tab after its tabs, once", async () => {
  const shown = StoreId.newTabId();
  listed = [{ id: shown, title: "Menu", url: "https://a.test/" }];

  expect(
    (await chatPageTabs({ browser, chatId, tabHost }))?.map((tab) => [
      tab.id,
      tab.tabless,
    ]),
  ).toEqual([
    [shown, undefined],
    [tabId, true],
  ]);

  listed = [
    ...listed,
    { id: tabId, title: "", url: "https://example.com/menu" },
  ];
  expect(
    (await chatPageTabs({ browser, chatId, tabHost }))?.map((tab) => tab.id),
  ).toEqual([shown, tabId]);
});

it("lists the tabs the chat's agents opened while the chat is in no tab group", async () => {
  const draft = StoreId.newTabId();
  tabHost.tabs = tabsAnswering(() => ({
    opened: [{ id: draft, title: "Draft", url: "https://example.com/" }],
    windows: [
      {
        groups: [
          {
            focused: 0,
            group: { id: "group_a" },
            sides: [
              {
                tabs: [
                  {
                    address: "https://example.com/",
                    id: draft,
                    isUp: true,
                    kind: "website",
                    title: "Draft",
                  },
                ],
              },
            ],
            title: "Draft",
          },
        ],
      },
    ],
  }));

  const tabs = await chatTabs({ browser, chatId, tabHost });

  expect(tabs?.pages.map((page) => page.id)).toEqual([draft, tabId]);
  expect(tabs?.standing).toBeUndefined();
});

it("lists the chat's pages with no tab while the chat is in no tab group", async () => {
  // As the window answers for a chat open in none of its groups, one the
  // person drives from another computer: the windows, and no group's pages.
  tabHost.tabs = tabsAnswering(() => ({ windows: [{ groups: [] }] }));

  const tabs = await chatTabs({ browser, chatId, tabHost });

  expect(tabs?.pages.map((page) => page.id)).toEqual([tabId]);
  // Which tabs stand in a group of the chat's is not known, rather than none.
  expect(tabs?.standing).toBeUndefined();
});
