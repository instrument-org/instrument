import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type OpenedTab } from "../../schemas/chat-state";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { type BrowserTargetId, browserTargetOf } from "../../types";
import { getChatState, setChatState } from "../chat-record";
import { chatDir } from "../record-folders";
import { forgetTab, noteTabCommand } from "../tab-activity";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { learnGoogleAccount, siteAccountKey, tabToReuse } from "./tab-reuse";

/** The chat's page tabs as the window lists them, and the one the person is working in. */
const window = vi.hoisted(() => ({
  pages: [] as { id: string; title: string; url: string }[],
  workedIn: undefined as string | undefined,
}));
const working = vi.hoisted(() => new Set<string>());

vi.mock(import("./window-tab"), async (importOriginal) => ({
  ...(await importOriginal()),
  askWindow: ({ action }: { action: { kind: string } }) =>
    Promise.resolve(
      action.kind === "list"
        ? {
            pages: window.pages,
            requestId: "list",
            windows: [
              {
                groups: [
                  {
                    focused: 1,
                    group: { id: "group" },
                    sides: [
                      {
                        tabs: [
                          {
                            address: "",
                            id: "tab_chat",
                            isThisChat: true,
                            isUp: true,
                            kind: "chat" as const,
                            title: "",
                          },
                        ],
                      },
                      {
                        tabs: window.pages.map((page) => ({
                          address: page.url,
                          id: page.id,
                          ...(page.id === window.workedIn
                            ? { isUp: true }
                            : {}),
                          kind: "website" as const,
                          title: page.title,
                        })),
                      },
                    ],
                    title: "",
                  },
                ],
              },
            ],
          }
        : undefined,
    ),
}));
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: (_chatId: ChatId, sessionId?: StoreId.Session) =>
    sessionId !== undefined && working.has(sessionId),
}));

const edited = new Set<string>();
const me = StoreId.newSessionId();
const other = StoreId.newSessionId();
let chatId: ChatId;
let root: string;

beforeEach(async () => {
  window.pages = [];
  window.workedIn = undefined;
  working.clear();
  edited.clear();
  root = await fs.mkdtemp(path.join(os.tmpdir(), "tab-reuse-"));
  chatId = createMockChatConfigForDir(
    path.join(root, "chats", ChatIdSchema.parse("tab-reuse-test")),
  );
  await fs.mkdir(chatDir(chatId), { recursive: true });
  const config = getWorkspaceConfig();
  setWorkspaceConfig({
    ...config,
    browser: {
      ...config.browser,
      isGuestEdited: (targetId: BrowserTargetId) => edited.has(targetId),
    },
  });
});

afterEach(async () => {
  for (const page of window.pages) {
    forgetTab(page.id);
  }
  await fs.rm(root, { force: true, recursive: true });
});

/** A tab in the chat's group at `url`, kept as the chat's agents opened it, for their own browsing unless `shown`. */
async function tabAt(
  url: string,
  { shown = false }: { shown?: boolean } = {},
): Promise<BrowserTargetId> {
  const id = browserTargetOf(StoreId.newTabId());
  window.pages.push({ id, title: `Page at ${url}`, url });
  const entry: OpenedTab = shown ? { id } : { id, reusable: true };
  const { openedTabs } = await getChatState(chatDir(chatId));
  await setChatState(chatDir(chatId), { openedTabs: [...openedTabs, entry] });
  return id;
}

const reuse = (url: string) =>
  tabToReuse({ chatId, sessionId: me, url }).then((tab) => tab?.id);

describe("siteAccountKey", () => {
  it.each([
    {
      case: "a Google app's /u/N/ and authuser=N name one account",
      same: [
        "https://mail.google.com/mail/u/1/#inbox",
        "https://mail.google.com/mail/?authuser=1",
      ],
    },
    {
      case: "a Google address naming no account is the first",
      same: [
        "https://calendar.google.com/calendar/r",
        "https://calendar.google.com/calendar/u/0/r",
      ],
    },
  ])("$case", ({ same: [a = "", b = ""] }) => {
    expect(siteAccountKey(a)).toBe(siteAccountKey(b));
  });

  it("tells Google accounts apart on one site", () => {
    expect(siteAccountKey("https://mail.google.com/mail/u/0/")).not.toBe(
      siteAccountKey("https://mail.google.com/mail/u/1/"),
    );
  });

  it("reads an authuser email as the account number it was seen landing on", () => {
    const asked = "https://mail.google.com/mail/?authuser=Sam%40example.com";
    expect(siteAccountKey(asked)).not.toBe(
      siteAccountKey("https://mail.google.com/mail/u/2/"),
    );
    learnGoogleAccount(asked, "https://mail.google.com/mail/u/2/#inbox");
    expect(siteAccountKey(asked)).toBe(
      siteAccountKey("https://mail.google.com/mail/u/2/"),
    );
  });

  it("keys any other site by its origin alone, port included", () => {
    expect(siteAccountKey("https://example.com/a?authuser=1")).toBe(
      siteAccountKey("https://example.com/b/u/2/"),
    );
    expect(siteAccountKey("http://localhost:3000/")).not.toBe(
      siteAccountKey("http://localhost:3001/"),
    );
  });

  it("has no key for an address that is not a web page's", () => {
    expect(siteAccountKey("file:///tmp/a.html")).toBeUndefined();
  });
});

describe("tabToReuse", () => {
  it("picks the reusable tab on the site and account an agent used last", async () => {
    const older = await tabAt("https://mail.google.com/mail/u/1/#inbox");
    const newer = await tabAt("https://mail.google.com/mail/u/1/#sent");
    await tabAt("https://mail.google.com/mail/u/0/#inbox");
    noteTabCommand(
      { tabId: older, targetId: older },
      { chatId, sessionId: me },
      1,
    );
    noteTabCommand(
      { tabId: newer, targetId: newer },
      { chatId, sessionId: me },
      2,
    );
    await expect(
      reuse("https://mail.google.com/mail/?authuser=1"),
    ).resolves.toBe(newer);
  });

  it("leaves a tab the chat showed the person", async () => {
    await tabAt("https://example.com/", { shown: true });
    await expect(reuse("https://example.com/b")).resolves.toBeUndefined();
  });

  it("leaves the tab the person is working in", async () => {
    window.workedIn = await tabAt("https://example.com/");
    await expect(reuse("https://example.com/b")).resolves.toBeUndefined();
  });

  it("leaves a tab whose page has the person's unsent input", async () => {
    edited.add(await tabAt("https://example.com/"));
    await expect(reuse("https://example.com/b")).resolves.toBeUndefined();
  });

  it("leaves a tab another session's running turn is working in, not one its own is", async () => {
    const tab = await tabAt("https://example.com/");
    noteTabCommand({ tabId: tab, targetId: tab }, { chatId, sessionId: other });
    working.add(other);
    await expect(reuse("https://example.com/b")).resolves.toBeUndefined();
    working.delete(other);
    noteTabCommand({ tabId: tab, targetId: tab }, { chatId, sessionId: me });
    working.add(me);
    await expect(reuse("https://example.com/b")).resolves.toBe(tab);
  });
});
