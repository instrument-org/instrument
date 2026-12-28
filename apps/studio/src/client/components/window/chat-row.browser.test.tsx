import type * as FaviconUrl from "@/client/lib/favicon-url";

import { applyBookmarkOpsAtom } from "@/client/bookmarks/store";
import { Toaster } from "@/client/components/ui/toaster";
import { resetDrafts } from "@/client/drafts/store";
import { siteIconChanged } from "@/client/lib/favicon-url";
import { toast } from "@/client/lib/toast";
import { toastList } from "@/client/lib/toast-list";
import { isMacOS } from "@/client/lib/utils";
import { type Draft } from "@/shared/drafts";
import { holdingTimers } from "@/tests/held-timers";
import { renderInBrowser } from "@/tests/render-browser";
import { chatAddressOf } from "@instrument-org/shared";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { createStore } from "jotai";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { page, userEvent } from "vitest/browser";

import { useChatActionsFor } from "./chat-actions";
import { type RowDensity } from "./chat-list-view";
import { ChatRow } from "./chat-row";
import { type Chat, type Project } from "./chats";
import { WindowContext, type WindowContextValue } from "./context";

/** What each of the row's own routes was asked, by name. */

const calls = vi.hoisted(() => ({
  archive: vi.fn(),
  developerDetails: vi.fn(),
  forAgent: vi.fn(),
  rename: vi.fn(),
  retitle: vi.fn(),
  read: vi.fn(),
  star: vi.fn(),
  unarchive: vi.fn(),
  unread: vi.fn(),
}));

/** `.invalid` sites given an icon partway through a test, as a page opened in a browser tab hands over its own. */
const givenIcon = vi.hoisted(() => new Set<string>());

/** Whether the row is drawn in developer mode, which is off unless a test turns it on. */
const developerMode = vi.hoisted(() => ({ enabled: false }));

vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => developerMode.enabled,
  useTabDeveloperMode: () => developerMode.enabled,
}));

// No app of the person's has a website here, so an app's mark opens its page.
vi.mock("@/client/components/window/use-own-apps", () => ({
  useOwnApps: () => [],
}));

// A site's icon comes over the app protocol, which only the main process
// answers, so here every site has a one-pixel icon except a `.invalid` one,
// which is left to the real address and fails the way a site with none does.
vi.mock("@/client/lib/favicon-url", async (importOriginal) => {
  const actual = await importOriginal<typeof FaviconUrl>();
  return {
    ...actual,
    useFaviconUrl: (url: string) =>
      url.includes(".invalid") && !givenIcon.has(url)
        ? actual.useFaviconUrl(url)
        : "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  };
});

// The routes the row's actions reach, each answering at once so what hangs
// off a success can be seen, and the one the open gestures bind whether or
// not they are used.
vi.mock("@/client/rpc/client", async () => {
  const routeOf = (call: Mock) => ({
    call: (input: unknown) => {
      call(input);
      return Promise.resolve();
    },
    mutationOptions: (options: object) => ({
      ...options,
      mutationFn: (input: unknown) => {
        call(input);
        return Promise.resolve();
      },
    }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      chatLocation: {
        developerDetails: routeOf(calls.developerDetails),
        forAgent: routeOf(calls.forAgent),
      },
      utils: {
        // The Finder's icon is decorative; the row draws its glyph without it.
        fileManagerApp: {
          queryOptions: () => ({
            queryFn: () => ({ appPath: null, iconUrl: null }),
            queryKey: ["fileManagerApp"],
          }),
        },
        openExternalLink: routeOf(vi.fn()),
        showFileInFolder: routeOf(vi.fn()),
      },
      workspace: {
        chats: {
          archive: routeOf(calls.archive),
          // A list that never answers, which the actions paint their marks onto.
          live: {
            rows: {
              call: () => new Promise(() => undefined),
            },
          },
          rename: routeOf(calls.rename),
          retitle: routeOf(calls.retitle),
          read: routeOf(calls.read),
          star: routeOf(calls.star),
          unarchive: routeOf(calls.unarchive),
          unread: routeOf(calls.unread),
        },
      },
    }),
  };
});

const sessionId = StoreId.newSessionId();

const CHAT_ID = ChatIdSchema.parse("2026-09-16-nest-eco-mode-guard");

/** The input every route of the row's is asked with. */
const INPUT = { id: CHAT_ID };

/** The moment every row is read at: a Wednesday afternoon. */

/** When the fixture's chat last moved, earlier the same day. */
const MOVED_AT = new Date(2026, 8, 16, 9, 11);

/** The afternoon the rows are read in: the same day the chat last moved. */
const NOW = new Date(2026, 8, 16, 14, 30);

/** The morning the fixture's chat began. */
const STARTED_AT = new Date(2026, 8, 16, 8, 46);

const ASK = "Guard the Nest eco mode before 5 p.m.";

const TITLE = "Second-floor Nest eco mode guard before 5 p.m.";

const REPLY = "Done: the automation now checks presence first.";

/** A long reply, so a clamp has something to cut. */
const LONG_REPLY =
  "Done: the automation now checks presence first, then the hour, then the thermostat's own schedule, and only then trips eco mode, which it also undoes on the way back before five so the second floor is warm when anyone comes up.";

function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    archived: false,
    holds: { apps: [], files: [], sites: [] },
    id: CHAT_ID,
    firstAsk: ASK,
    lastUserMessageAt: STARTED_AT.getTime(),
    messageCount: 0,
    latest: { at: MOVED_AT.getTime(), kind: "reply", text: REPLY },
    sessionId,
    starred: false,
    status: "idle",
    title: TITLE,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: overrides.status === "working",
    ...overrides,
  };
}

const HOUSE: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  emoji: "🏠",
  id: "house",
  name: "House",
};

const MONEY: Project = {
  color: "#d4a017",
  created: new Date(2),
  emoji: "💸",
  id: "money",
  name: "Money",
};

/** The row's own action, by name, wherever on the row it stands. */
function actionOf(row: HTMLElement, label: string) {
  const action = row.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!action) {
    throw new Error(`no ${label}`);
  }
  return action;
}

/** The bar of actions at the row's right end, and what it offers, in order. */
function barOf(row: HTMLElement) {
  const bar = row.querySelector<HTMLElement>('[data-slot="row-actions"]');
  if (!bar) {
    throw new Error("no action bar");
  }
  return {
    bar,
    // The actions past the control that files the chat, which leads.
    labels: [...bar.querySelectorAll("button")]
      .map((button) => button.getAttribute("aria-label"))
      .filter((label) => label !== "Project"),
  };
}

/** The unread dot on the chat's mark. */
function dotOf(row: HTMLElement) {
  return row.querySelector<HTMLElement>("[data-chat-mark]");
}

/** The first line of a tall row: the title and the pills at its end. */
function firstLineOf(row: HTMLElement) {
  const line = row.firstElementChild?.firstElementChild;
  if (!(line instanceof HTMLElement)) {
    throw new TypeError("no first line");
  }
  return line;
}

function isHTMLElement(element: Element): element is HTMLElement {
  return element instanceof HTMLElement;
}

/** The marks on the row's line of holds: the file chips, the bare marks, and the count. */
function marksOf(row: HTMLElement) {
  const line = row.querySelector<HTMLElement>('[data-slot="holds"]');
  return line ? [...line.children].filter(isHTMLElement) : [];
}

/** The window the pane sits in, as far as a row can tell: every opener lands in a tab of its own. */
function paneWindow(openScreen = vi.fn()): WindowContextValue {
  return {
    ask: vi.fn(),
    browser: null,
    openPage: vi.fn(),
    openPath: vi.fn(),
    openScreen,
  };
}

/** The agent's latest line, the one thing on the row set in the smaller size. */
function peekOf(row: HTMLElement) {
  return row.querySelector<HTMLElement>('[class*="text-[12px]"]');
}

/** The time at the end of the title's line. */
function timeOf(row: HTMLElement) {
  const time = row.querySelector<HTMLElement>(".tabular-nums");
  if (!time) {
    throw new Error("no time");
  }
  return time;
}

/** The name of the project the chat is filed under: a label, not a control. */
function pillOf(row: HTMLElement) {
  return row.querySelector<HTMLElement>('[data-slot="project-words"]');
}

async function renderRow(
  row: Chat,
  {
    density,
    onOpen = vi.fn(),
    onSetProject = vi.fn(),
    openScreen = vi.fn(),
    store,
  }: {
    density?: RowDensity;
    onOpen?: Mock<() => void>;
    onSetProject?: Mock<(project: null | string) => void>;
    openScreen?: Mock<(href: string) => void>;
    store?: ReturnType<typeof createStore>;
  } = {},
) {
  const { rows, ...rest } = await renderRows([row], {
    density,
    onOpen,
    onSetProject,
    openScreen,
    store,
  });
  const [element] = rows;
  if (!element) {
    throw new Error("no row");
  }
  return { ...rest, onOpen, onSetProject, openScreen, row: element };
}

/** A store with the chat kept as a bookmark, which is what puts a star on its row. */
async function withChatBookmarked() {
  const store = createStore();
  await store.set(applyBookmarkOpsAtom, [
    {
      bookmark: {
        id: "chat-bookmark",
        order: 0,
        title: TITLE,
        url: chatAddressOf(CHAT_ID),
      },
      type: "add",
    },
  ]);
  return store;
}

/** Takes the chat's bookmark away again, since the bookmarks outlast one test. */
async function forgetChatBookmark(store: ReturnType<typeof createStore>) {
  await store.set(applyBookmarkOpsAtom, [
    { id: "chat-bookmark", type: "remove" },
  ]);
}

/** Several rows at once, each in a box of the list's width, so one test can compare them without a second render. */
async function renderRows(
  chats: Chat[],
  {
    density,
    onOpen = vi.fn(),
    onSetProject = vi.fn(),
    openScreen = vi.fn(),
    panelWidth,
    store,
  }: {
    density?: RowDensity;
    onOpen?: Mock<() => void>;
    onSetProject?: Mock<(project: null | string) => void>;
    openScreen?: Mock<(href: string) => void>;
    /** The width of a side panel around the rows, as the container their `@` classes read. */
    panelWidth?: number;
    /** A store with atoms already set, for what the row reads beyond its props. */
    store?: ReturnType<typeof createStore>;
  } = {},
) {
  // The rows' actions come from the list, which asks once for all of them.
  function Rows() {
    const actionsFor = useChatActionsFor();
    return chats.map((entry, index) => (
      <div
        key={index}
        style={
          panelWidth === undefined
            ? { width: "400px" }
            : { containerType: "inline-size", width: `${panelWidth}px` }
        }
      >
        <ChatRow
          actions={actionsFor(entry)}
          appsBySlug={
            new Map([
              ["github", { name: "GitHub", site: "https://github.com" }],
              [
                "gmail",
                {
                  home: "https://mail.google.com",
                  name: "Gmail",
                  site: "https://gmail.com",
                },
              ],
              [
                "apple-notes",
                { local: true, name: "Apple Notes", site: "https://apple.com" },
              ],
            ])
          }
          chat={entry}
          density={density}
          isOpen={false}
          now={NOW}
          onDelete={vi.fn()}
          onNewProject={vi.fn()}
          onOpen={onOpen}
          onSetProject={onSetProject}
          projects={[HOUSE, MONEY]}
        />
      </div>
    ));
  }
  const window = paneWindow(openScreen);
  const rendered = await renderInBrowser(
    <WindowContext value={window}>
      {/* The toasts the row's actions raise land here. */}
      <Toaster />
      <Rows />
    </WindowContext>,
    store ? { store } : {},
  );
  const rows = [
    ...rendered.container.querySelectorAll<HTMLElement>('[role="button"]'),
  ];
  // The pointer is shared across test files and may rest wherever another
  // left it, over a row just drawn, where the pills step aside for the
  // row's controls. Each test starts with no row under it.
  for (const row of rows) {
    await userEvent.unhover(row);
  }
  return { ...rendered, onOpen, onSetProject, openScreen, rows, window };
}

/** The title, which is the one line of words every row has. */
function titleOf(row: HTMLElement) {
  const title = [...row.querySelectorAll("span")].find(
    (span) => span.textContent === TITLE,
  );
  if (!title) {
    throw new Error("no title");
  }
  return title;
}

describe("ChatRow", () => {
  afterEach(() => {
    resetDrafts();
  });

  it("stacks: the title with the time at its end, the latest under it, then the project and the files", async () => {
    const { row } = await renderRow(
      chat({
        holds: {
          apps: [],
          files: ["/Users/sam/chat/out/report.md"],
          sites: [],
        },
        project: "house",
      }),
    );
    const first = firstLineOf(row);
    expect(first.textContent).toBe(`${TITLE}8:46 AM`);
    expect(row.textContent).not.toContain(ASK);
    const peek = peekOf(row);
    expect(peek?.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      first.getBoundingClientRect().bottom,
    );
    const project = pillOf(row);
    expect(project?.textContent).toBe("House");
    const [chip] = marksOf(row);
    expect(chip?.textContent).toBe("report.md");
    for (const third of [project, chip]) {
      expect(third?.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        peek?.getBoundingClientRect().bottom ?? 0,
      );
    }
    expect(chip?.getBoundingClientRect().left).toBeGreaterThan(
      project?.getBoundingClientRect().right ?? 0,
    );
  });

  it.each<["one" | "two", string]>([
    ["two", "House"],
    ["one", ""],
  ])("at %s lines, keeps the lines it has", async (density, second) => {
    const { row } = await renderRow(chat({ project: "house" }), { density });
    expect(firstLineOf(row).textContent).toContain(TITLE);
    const lines = row.firstElementChild?.children.length;
    expect(lines).toBe(density === "two" ? 2 : 1);
    if (second) {
      expect(pillOf(row)?.textContent).toBe(second);
    }
  });

  it.each([
    ["the project's mark in a narrow panel", 264, '[role="img"]'],
    ["the project's name in a wide panel", 400, '[data-slot="project-words"]'],
  ])(
    "at one line, shows %s just before the time rather than ahead of the title",
    async (_case, panelWidth, selector) => {
      const { rows } = await renderRows(
        [chat({ project: "house" }), chat({ project: undefined })],
        { density: "one", panelWidth },
      );
      const [filed, loose] = rows;
      if (!filed || !loose) {
        throw new Error("no rows");
      }
      const shown = [...filed.querySelectorAll<HTMLElement>(selector)].find(
        (each) => each.getBoundingClientRect().width > 0,
      );
      expect(shown?.getAttribute("aria-label") ?? shown?.textContent).toBe(
        "House",
      );
      // The other form takes no room.
      expect(
        [
          ...filed.querySelectorAll<HTMLElement>(
            '[role="img"][aria-label="House"], [data-slot="project-words"]',
          ),
        ].filter((each) => each.getBoundingClientRect().width > 0),
      ).toEqual([shown]);
      expect(firstLineOf(filed).contains(shown ?? null)).toBe(true);
      // Every title starts at the same edge, filed or not.
      expect(titleOf(filed).getBoundingClientRect().left).toBe(
        titleOf(loose).getBoundingClientRect().left,
      );
      const time = timeOf(filed).getBoundingClientRect();
      const project = shown?.getBoundingClientRect();
      expect(project?.right).toBeLessThanOrEqual(time.left);
      expect(project?.right).toBeGreaterThan(time.left - 16);
    },
  );

  it("names the project in full on its own line in a narrow panel", async () => {
    const { rows } = await renderRows([chat({ project: "house" })], {
      density: "two",
      panelWidth: 264,
    });
    const shown = rows[0] && pillOf(rows[0]);
    expect(shown?.textContent).toBe("House");
    expect(shown?.getBoundingClientRect().width).toBeGreaterThan(0);
  });

  it("at two lines, ends what the chat holds at the time's right edge", async () => {
    const { row } = await renderRow(
      chat({ holds: { apps: ["github"], files: [], sites: [] } }),
      { density: "two" },
    );
    expect(marksOf(row).at(-1)?.getBoundingClientRect().right).toBe(
      timeOf(row).getBoundingClientRect().right,
    );
  });

  it("keeps one row height whether a chat holds anything or has said anything", async () => {
    const { rows } = await renderRows([
      chat({
        holds: {
          apps: [],
          files: ["/Users/sam/chat/out/report.md"],
          sites: [],
        },
      }),
      chat(),
      chat({ latest: undefined }),
      chat({ status: "working" }),
    ]);
    const heights = new Set(
      rows.map((row) => Math.round(row.getBoundingClientRect().height)),
    );
    expect(heights.size).toBe(1);
  });

  it("gives the latest line one line", async () => {
    const { row } = await renderRow(
      chat({
        latest: { at: MOVED_AT.getTime(), kind: "reply", text: LONG_REPLY },
      }),
    );
    const peek = peekOf(row);
    expect(peek?.querySelector(".truncate")).not.toBeNull();
    expect(peek?.getBoundingClientRect().height).toBeLessThan(24);
  });

  it("shows a path in the latest line without its quotes", async () => {
    const { row } = await renderRow(
      chat({
        latest: {
          at: MOVED_AT.getTime(),
          kind: "reply",
          text: '"/Users/casey/My Docs" dude',
        },
      }),
    );
    expect(peekOf(row)?.textContent).toBe("/Users/casey/My Docs dude");
  });

  it("carries no reply count, and the time", async () => {
    const { row } = await renderRow(chat());
    expect(row.querySelector('[aria-label="3 replies"]')).toBeNull();
    expect(firstLineOf(row).textContent).toBe(`${TITLE}8:46 AM`);
  });

  it.each<[string, Partial<Chat>, string | undefined, string | undefined]>([
    ["quiet", {}, undefined, undefined],
    ["unseen", { unread: true }, "unread", "unread"],
    ["working", { status: "working", working: true }, undefined, undefined],
    ["asking", { status: "waiting", working: true }, undefined, undefined],
    ["asking, unseen", { status: "waiting", unread: true }, "unread", "unread"],
  ])(
    "wears its dot when %s: for what is unseen alone",
    async (_, overrides, atThree, atOne) => {
      const { row } = await renderRow(chat(overrides));
      expect(dotOf(row)?.dataset.chatMark).toBe(atThree);
      const { row: short } = await renderRow(chat(overrides), {
        density: "one",
      });
      expect(dotOf(short)?.dataset.chatMark).toBe(atOne);
    },
  );

  it.each(["one", "two", "three"] as const)(
    "shows the badge once at %s lines, on the mark, while it waits or has stopped",
    async (density) => {
      const { rows } = await renderRows(
        [
          chat({ status: "waiting" }),
          chat({ status: "failed" }),
          chat({ unread: true }),
        ],
        { density },
      );
      expect(
        rows.map((row) =>
          [...row.querySelectorAll<HTMLElement>("[data-chat-badge]")].map(
            (badge) => badge.dataset.chatBadge,
          ),
        ),
      ).toEqual([["asking"], ["stopped"], []]);
      // The words say the state with no icon of their own.
      for (const row of rows) {
        expect(peekOf(row)?.querySelector("svg") ?? null).toBeNull();
      }
    },
  );

  it("sets the title in semibold only while something in it is unseen", async () => {
    const { rows } = await renderRows([chat({ unread: true }), chat()]);
    const [unseen, seen] = rows;
    if (!unseen || !seen) {
      throw new Error("no rows");
    }
    expect(titleOf(unseen).className).toContain("font-semibold");
    expect(titleOf(seen).className).not.toContain("font-semibold");
  });

  /** A reply of this chat's waiting, with these words. */
  const reply = (words: string, more: Pick<Draft, "send"> = {}) => ({
    chatId: CHAT_ID,
    createdAt: 1,
    id: "reply",
    updatedAt: 1,
    words,
    ...more,
  });

  it("says Draft in red right after the title while a reply waits in the chat", async () => {
    resetDrafts([reply("and keep the porch light on")]);
    const { row } = await renderRow(chat({ project: "house" }), {
      store: createStore(),
    });
    const draft = [...row.querySelectorAll("span")].find(
      (span) => span.textContent === "Draft",
    );
    expect(draft?.className).toContain("text-error-700");
    // Beside the title's words, and never the draft's words.
    const title = titleOf(row).getBoundingClientRect();
    const worn = draft?.getBoundingClientRect();
    expect(worn?.left).toBeGreaterThanOrEqual(title.right);
    expect(worn?.left).toBeLessThan(title.right + 16);
    expect(row.textContent).not.toContain("porch light");
  });

  it.each([
    ["a reply that is only whitespace", reply("  \n")],
    [
      "a draft on its way into the chat",
      reply("what's my latest tweet", {
        send: { chatId: CHAT_ID, stage: "sending" },
      }),
    ],
  ])("says nothing of %s", async (_case, draft) => {
    resetDrafts([draft]);
    const { row } = await renderRow(chat(), { store: createStore() });
    expect(row.textContent).not.toContain("Draft");
  });

  it("names its project in the project's ink", async () => {
    const { row } = await renderRow(chat({ project: "money" }));
    const names = [...row.querySelectorAll('[data-slot="project-words"]')];
    expect(names.map((name) => name.textContent)).toEqual(["Money"]);
  });

  it("shows the step in brand while working, and the question while waiting", async () => {
    const { rows } = await renderRows([
      chat({
        // The workspace names a working chat's step in `latest`, the same
        // step the line under its title shows.
        latest: {
          at: MOVED_AT.getTime(),
          kind: "step",
          text: "Reading the automation",
        },
        status: "working",
      }),
      chat({
        latest: {
          at: MOVED_AT.getTime(),
          kind: "question",
          text: "Reuse the old CSR, or generate a new one?",
        },
        status: "waiting",
      }),
    ]);
    const [working, waiting] = rows;
    if (!working || !waiting) {
      throw new Error("no rows");
    }
    expect(working.querySelector(".brand-shiny-text")?.textContent).toBe(
      "Reading the automation",
    );
    expect(peekOf(working)?.textContent).toBe("Reading the automation");
    const peek = peekOf(waiting);
    expect(peek?.textContent).toBe("Reuse the old CSR, or generate a new one?");
  });

  it("shows only Instrument is working until a task starts", async () => {
    const working = chat({
      latest: undefined,
      status: "working",
    });
    const { row } = await renderRow(working);
    expect(peekOf(row)?.textContent).toBe("Instrument is working");
  });

  it("says a chat stopped on an error in red, in place of its latest line", async () => {
    const { row } = await renderRow(chat({ status: "failed" }));
    expect(peekOf(row)?.textContent).toBe("Stopped on an error");
  });

  it.each([
    {
      expected: "Interrupted when the app closed",
      status: "failed" as const,
      stoppedFor: "closing" as const,
    },
    {
      expected: "Interrupted when Instrument ran into a problem",
      status: "failed" as const,
      stoppedFor: "restarted" as const,
    },
    { expected: "Stopped at a usage limit", stoppedFor: "usage" as const },
    { expected: "Stopped: needs a plan", stoppedFor: "plan" as const },
    {
      expected: "Stopped: payment didn’t go through",
      stoppedFor: "payment" as const,
    },
  ])(
    "says $expected, with no mark, for a chat stopped for its $stoppedFor",
    async ({ expected, status = "limited" as const, stoppedFor }) => {
      const { row } = await renderRow(chat({ status, stoppedFor }));
      const peek = peekOf(row);
      expect(peek?.textContent).toBe(expected);
      expect(peek?.querySelector("svg")).toBeNull();
    },
  );

  it("has no latest line for an idle chat with nothing to say", async () => {
    const { row } = await renderRow(chat({ latest: undefined }));
    expect(peekOf(row)).toBeNull();
    expect(row.textContent).toBe(`${TITLE}8:46 AM`);
  });

  it("opens the chat from a click anywhere on it, and from Enter", async () => {
    const { onOpen, openScreen, row } = await renderRow(
      chat({ project: "house" }),
    );
    row.click();
    firstLineOf(row).click();
    titleOf(row).click();
    peekOf(row)?.click();
    expect(onOpen).toHaveBeenCalledTimes(4);
    row.focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(5);
    expect(openScreen).not.toHaveBeenCalled();
  });

  it.each([
    {
      event: () =>
        new MouseEvent("click", {
          bubbles: true,
          ctrlKey: !isMacOS(),
          metaKey: isMacOS(),
        }),
      gesture: "modified click",
    },
    {
      event: () => new MouseEvent("auxclick", { bubbles: true, button: 1 }),
      gesture: "middle click",
    },
  ])(
    "opens the chat in a tab behind the one up on a $gesture",
    async ({ event }) => {
      const { onOpen, openScreen, row } = await renderRow(chat());
      titleOf(row).dispatchEvent(event());
      expect(onOpen).not.toHaveBeenCalled();
      expect(openScreen).toHaveBeenCalledWith(`/chats/${CHAT_ID}`, {
        gesture: "background",
      });
    },
  );

  it("opens the chat in a tab in front of the one up on a Shift-click", async () => {
    const { onOpen, openScreen, row } = await renderRow(chat());
    titleOf(row).dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    );
    expect(onOpen).not.toHaveBeenCalled();
    expect(openScreen).toHaveBeenCalledWith(`/chats/${CHAT_ID}`, {
      gesture: "newTab",
    });
  });

  it("tints the full width on hover and swaps the time for the corner's controls", async () => {
    const { row } = await renderRow(
      chat({
        holds: {
          apps: [],
          files: ["/Users/sam/chat/out/report.md"],
          sites: [],
        },
        project: "house",
      }),
    );
    const control = row.querySelector<HTMLElement>('[aria-label="Project"]');
    const pill = [...row.querySelectorAll("span")].findLast(
      (span) => span.textContent === "8:46 AM",
    );
    if (!control || !pill) {
      throw new Error("no project control or time");
    }
    // The pointer is shared across test files, so it may sit wherever another
    // file left it, over the row just drawn. Move it off before reading rest.
    await userEvent.unhover(row);
    // Out of the flow at rest: it takes no room until the pointer arrives.
    expect(control.getClientRects().length).toBe(0);
    expect(pill.getClientRects().length).toBeGreaterThan(0);
    const chipBefore = marksOf(row)[0]?.getBoundingClientRect();
    const titleBefore = titleOf(row).getBoundingClientRect();
    await userEvent.hover(titleOf(row));
    await vi.waitFor(() => {
      expect(control.getClientRects().length).toBeGreaterThan(0);
    });
    // In the row's top corner, where the time was, which steps aside.
    expect(pill.getClientRects().length).toBe(0);
    const box = control.getBoundingClientRect();
    const edge = row.getBoundingClientRect();
    expect(box.top).toBeLessThan(titleBefore.bottom);
    expect(box.right).toBeLessThanOrEqual(edge.right);
    // The fill is a rounded one across the row's full width.
    const face = getComputedStyle(row);
    expect(face.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(face.borderRadius).not.toBe("0px");
    // Nothing on the row moves with the pointer.
    expect(titleOf(row).getBoundingClientRect()).toEqual(titleBefore);
    expect(marksOf(row)[0]?.getBoundingClientRect()).toEqual(chipBefore);
    await userEvent.unhover(titleOf(row));
  });

  it("carries what it holds as chips named for the files and bare marks for the rest, behind a count past a few", async () => {
    const holds = {
      apps: ["github"],
      files: ["/Users/sam/chat/out/report.md", "/Users/sam/chat/out/data.csv"],
      sites: ["wakatime.com", "example.com", "example.org", "example.net"],
    };
    const { rows } = await renderRows([chat({ holds })]);
    for (const row of rows) {
      const marks = marksOf(row);
      // Five marks, then a count of the two that did not get one.
      expect(marks).toHaveLength(6);
      expect(marks.at(-1)?.textContent).toBe("+2");
      // The files first, newest first, each named and a door; the app and
      // the sites bare, and nothing to press: the chat's face, not its
      // openers.
      expect(marks.slice(0, 2).map((mark) => mark.textContent)).toEqual([
        "data.csv",
        "report.md",
      ]);
      expect(marks.slice(0, 2).every((mark) => mark.tagName === "BUTTON")).toBe(
        true,
      );
      expect(
        marks
          .slice(2, 5)
          .every(
            (mark) =>
              mark.textContent === "" && Object.hasOwn(mark.dataset, "inert"),
          ),
      ).toBe(true);
      expect(row.textContent).not.toContain("/Users/sam/chat");
      expect(row.textContent).not.toContain("wakatime.com");
    }
  });

  it("at two lines, draws files of one type as one mark and their count", async () => {
    const { row } = await renderRow(
      chat({
        holds: {
          apps: [],
          files: [
            ...Array.from(
              { length: 5 },
              (_, index) => `/Users/sam/chat/out/note-${index}.md`,
            ),
            "/Users/sam/chat/out/data.csv",
            "/Users/sam/chat/out/other.csv",
          ],
          sites: [],
        },
      }),
      { density: "two" },
    );
    expect(marksOf(row).map((mark) => mark.textContent)).toEqual(["2", "5"]);
  });

  it("raises the row's menu from a right click on the empty line past what it holds", async () => {
    const { row } = await renderRow(
      chat({ holds: { apps: [], files: [], sites: ["wakatime.com"] } }),
    );
    const line = row.querySelector<HTMLElement>('[data-slot="holds"]');
    if (!line) {
      throw new Error("no line of holds");
    }
    const { height, left, top, width } = line.getBoundingClientRect();
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: left + width - 4,
      clientY: top + height / 2,
    });
    line.dispatchEvent(event);
    // Refused, so the window's own menu does not answer as well.
    expect(event.defaultPrevented).toBe(true);
    await expect
      .element(page.getByRole("menuitem", { name: "Open in New Tab" }))
      .toBeVisible();
  });

  it("keeps what it holds to one line, the files first, clipped at the row's edge rather than wrapped", async () => {
    const files = Array.from(
      { length: 4 },
      (_, index) => `/Users/sam/chat/out/a-report-with-a-long-name-${index}.md`,
    );
    const holds = { apps: ["github"], files, sites: ["wakatime.com"] };
    const { rows } = await renderRows([
      chat({ holds }),
      chat({ holds: { ...holds, files: files.slice(0, 1) } }),
    ]);
    const [many, few] = rows;
    if (!many || !few) {
      throw new Error("no rows");
    }
    const marks = marksOf(many);
    const line = marks[0]?.parentElement;
    if (!line) {
      throw new Error("no line of holds");
    }
    // One line whatever it holds: every mark centered on one height (a bare
    // mark is shorter than a chip), and the row no taller than one holding
    // what fits.
    expect(
      new Set(
        marks.map((mark) => {
          const { height, top } = mark.getBoundingClientRect();
          return Math.round(top + height / 2);
        }),
      ).size,
    ).toBe(1);
    expect(many.getBoundingClientRect().height).toBe(
      few.getBoundingClientRect().height,
    );
    // More than the row shows, and none of it past the row's edge.
    expect(line.scrollWidth).toBeGreaterThan(line.clientWidth);
    expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(
      many.getBoundingClientRect().right,
    );
    expect(marks.slice(0, 4).map((mark) => mark.textContent)).toEqual(
      files.toReversed().map((path) => path.split("/").at(-1)),
    );
  });

  it("shows the newest kinds of file whole at two lines in the narrowest panel, then a count of the rest", async () => {
    const kinds = ["csv", "html", "png", "txt", "md"];
    const files = kinds.flatMap((kind) =>
      Array.from(
        { length: 12 },
        (_, index) => `/Users/sam/out/${index}.${kind}`,
      ),
    );
    const { rows } = await renderRows(
      [chat({ holds: { apps: [], files, sites: [] } })],
      { density: "two", panelWidth: 240 },
    );
    const marks = rows[0] ? marksOf(rows[0]) : [];
    const line = marks[0]?.parentElement?.getBoundingClientRect();
    expect(marks.map((mark) => mark.textContent)).toEqual([
      "12",
      "12",
      "12",
      "+24",
    ]);
    for (const mark of marks) {
      const { left, right } = mark.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(line?.left ?? Infinity);
      expect(right).toBeLessThanOrEqual((line?.right ?? 0) + 0.5);
    }
  });

  it("draws a site of an app the chat holds as the app alone", async () => {
    const { row } = await renderRow(
      chat({
        holds: {
          apps: ["github", "gmail", "apple-notes"],
          files: [],
          sites: [
            "github.com",
            "gist.github.com",
            "mail.google.com",
            "docs.google.com",
            "apple.com",
          ],
        },
      }),
    );
    // The app's own domain, a subdomain of it, and the host of its web app
    // fold into the app; another app's maker's site, a sibling under the
    // same parent, and the site of an app that runs here do not.
    // The apps first, then the sites, newest first.
    const marks = marksOf(row);
    expect(marks).toHaveLength(5);
    expect(
      marks
        .slice(3)
        .map((mark) =>
          mark
            .querySelector("[alt], [aria-label]")
            ?.getAttribute(mark.querySelector("[alt]") ? "alt" : "aria-label"),
        ),
    ).toEqual(["Favicon for apple.com", "Favicon for docs.google.com"]);
  });

  it("names a bare mark in its tooltip", async () => {
    // An app the workspace does not know draws its initial, which needs no
    // icon to arrive before the mark holds still under the pointer.
    const { row } = await renderRow(
      chat({ holds: { apps: ["paper"], files: [], sites: [] } }),
    );
    const [app] = marksOf(row);
    if (!app) {
      throw new Error("no mark");
    }
    await userEvent.hover(app);
    // The tooltip and the announcement it carries for the screen reader are
    // two elements with the role; either says the name.
    await expect
      .element(page.getByRole("tooltip").first())
      .toHaveTextContent("paper");
    await userEvent.unhover(app);
  });

  it("leaves out a site whose icon resolves nowhere, rather than drawing a globe for it", async () => {
    const { row } = await renderRow(
      chat({
        holds: {
          apps: ["paper"],
          files: [],
          // A name no resolver answers, so the proxy and the site both fail
          // it, and quickly.
          sites: ["no-such-site.invalid"],
        },
      }),
    );
    // The site's mark goes once its icon has failed everywhere; the app's
    // stays.
    await vi.waitFor(
      () => {
        expect(marksOf(row)).toHaveLength(1);
      },
      { timeout: 5000 },
    );
    expect(
      row.querySelector('[aria-label="Favicon for no-such-site.invalid"]'),
    ).toBe(null);
  });

  it("brings a site back once it is given the icon it failed to have", async () => {
    const site = "later-icon.invalid";
    const { row } = await renderRow(
      chat({ holds: { apps: [], files: [], sites: [site] } }),
    );
    // Gone once its first lookup fails...
    await vi.waitFor(
      () => {
        expect(marksOf(row)).toHaveLength(0);
      },
      { timeout: 5000 },
    );
    // ...and back in the same row, with no remount, once it has an icon.
    givenIcon.add(`https://${site}`);
    siteIconChanged(site);
    await vi.waitFor(() => {
      expect(marksOf(row)).toHaveLength(1);
    });
    expect(row.querySelector(`img[alt="Favicon for ${site}"]`)).not.toBeNull();
  });

  it("lists every hold by name behind the count, never a slug or a path", async () => {
    const files = Array.from(
      { length: 6 },
      (_, index) => `/Users/sam/chat/out/report-${index}.md`,
    );
    const { row } = await renderRow(
      chat({ holds: { apps: ["paper"], files, sites: [] } }),
    );
    const count = marksOf(row).at(-1);
    if (!count) {
      throw new Error("no count");
    }
    await userEvent.click(count);
    const list = page.getByRole("dialog");
    await expect.element(list).toBeVisible();
    const rows = [...list.element().querySelectorAll('[data-slot="hold"]')];
    // The app's row carries its initial as its icon, then its name.
    expect(rows.map((entry) => entry.textContent)).toEqual([
      ...files.toReversed().map((path) => path.split("/").at(-1)),
      "Ppaper",
    ]);
    // The files are doors; the app is named and nothing more.
    expect(rows.map((entry) => entry.tagName)).toEqual([
      ...files.map(() => "BUTTON"),
      "SPAN",
    ]);
    await userEvent.keyboard("{Escape}");
  });

  it("opens a file it holds inside its chat, as a tab of the chat's group, shown, without opening the row; an app or a site it used opens nothing", async () => {
    const { onOpen, openScreen, row, window } = await renderRow(
      chat({
        holds: {
          apps: ["github"],
          files: ["/Users/sam/chat/out/report.md"],
          sites: [],
        },
      }),
    );
    const [file, app] = marksOf(row);
    file?.click();
    expect(onOpen).not.toHaveBeenCalled();
    expect(window.openPath).toHaveBeenCalledWith(
      "/Users/sam/chat/out/report.md",
      { from: { chat: CHAT_ID, kind: "chat" } },
    );
    file?.dispatchEvent(
      new MouseEvent("auxclick", { bubbles: true, button: 1 }),
    );
    expect(window.openPath).toHaveBeenCalledTimes(2);
    app?.click();
    expect(onOpen).not.toHaveBeenCalled();
    expect(openScreen).not.toHaveBeenCalled();
  });

  it("opens the chat's project list from the corner's project control, which files the chat rather than opening it, and holds the corner while the list leaves", async () => {
    const { onOpen, onSetProject, row } = await renderRow(
      chat({ project: "house" }),
    );
    const control = row.querySelector<HTMLElement>('[aria-label="Project"]');
    if (!control) {
      throw new Error("no project control");
    }
    // The control is in the flow only while the pointer is on the row.
    await userEvent.hover(titleOf(row));
    await vi.waitFor(() => {
      expect(control.getClientRects().length).toBeGreaterThan(0);
    });
    await userEvent.click(control);
    const list = page.getByRole("menu");
    await expect.element(list).toBeVisible();
    // The pointer leaves as the list closes; the control stays for the
    // list's way out, so the list is not left without an anchor. The hold is
    // a timer that starts as the pick closes the list, held from before the
    // pick so the round trips to the browser cannot outlast it.
    await holdingTimers(async () => {
      await userEvent.click(list.getByText("Money"));
      expect(onSetProject).toHaveBeenCalledWith("money");
      expect(onOpen).not.toHaveBeenCalled();
      await userEvent.keyboard("{Escape}");
      await userEvent.unhover(row);
      expect(control.getClientRects().length).toBeGreaterThan(0);
    });
    await vi.waitFor(() => {
      expect(control.getClientRects().length).toBe(0);
    });
  });
});

/** The Undo on the toast that says `message`, once the toast is up. */
async function undoOf(message: string) {
  const line = page.getByText(message);
  await expect.element(line).toBeVisible();
  const undo = line
    .element()
    .closest("[data-toast]")
    ?.querySelector<HTMLButtonElement>("[data-button]");
  if (!undo) {
    throw new Error(`no undo on ${message}`);
  }
  return undo;
}

describe("the row's actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // A toast lingers through its exit, so the next case waits it out.
  afterEach(async () => {
    toast.dismiss();
    developerMode.enabled = false;
    await expect.poll(() => toastList.getToasts().length).toBe(0);
  });

  it("end the title's line while the pointer is on it, out of the flow at rest", async () => {
    const { row } = await renderRow(chat());
    const { bar, labels } = barOf(row);
    expect(labels).toEqual(["Archive", "Mark as Unread", "Add to Bookmarks"]);
    // The pointer is wherever the last test left it, which may be here.
    await userEvent.unhover(row);
    expect(bar.getClientRects().length).toBe(0);
    const before = titleOf(row).getBoundingClientRect();
    await userEvent.hover(titleOf(row));
    await vi.waitFor(() => {
      expect(bar.getClientRects().length).toBeGreaterThan(0);
    });
    const box = bar.getBoundingClientRect();
    const edge = row.getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(edge.right);
    expect(box.right).toBeGreaterThan(edge.right - 80);
    expect(box.top).toBeGreaterThanOrEqual(edge.top);
    // Nothing on the row moved for them but the project control's arrival in
    // front of the title.
    expect(titleOf(row).getBoundingClientRect().top).toBeCloseTo(before.top, 0);
    await userEvent.unhover(titleOf(row));
  });

  it("puts the chat away from its edge, short of the door, and offers it back from the toast", async () => {
    const { onOpen, row } = await renderRow(chat());
    await userEvent.hover(titleOf(row));
    await userEvent.click(actionOf(row, "Archive"));
    expect(calls.archive).toHaveBeenCalledWith(INPUT);
    expect(onOpen).not.toHaveBeenCalled();
    await userEvent.click(await undoOf("Archived"));
    expect(calls.unarchive).toHaveBeenCalledWith(INPUT);
    // The way back has its own undo, which is the way there again.
    await userEvent.click(await undoOf("Unarchived"));
    expect(calls.archive).toHaveBeenCalledTimes(2);
  });

  it("offers a chat put away the way back", async () => {
    const { row } = await renderRow(chat({ archived: true }));
    expect(barOf(row).labels).toEqual([
      "Unarchive",
      "Mark as Unread",
      "Add to Bookmarks",
    ]);
    await userEvent.hover(titleOf(row));
    await userEvent.click(actionOf(row, "Unarchive"));
    expect(calls.unarchive).toHaveBeenCalledWith(INPUT);
    expect(calls.archive).not.toHaveBeenCalled();
    await expect.element(page.getByText("Unarchived")).toBeVisible();
  });

  it.each<[string, Partial<Chat>, Mock]>([
    ["Mark as Read", { unread: true }, calls.read],
    ["Mark as Unread", { unread: false }, calls.unread],
  ])(
    "offers %s, which asks the route and says nothing",
    async (label, overrides, call) => {
      const { onOpen, row } = await renderRow(chat(overrides));
      await userEvent.hover(titleOf(row));
      await userEvent.click(actionOf(row, label));
      expect(call).toHaveBeenCalledWith(INPUT);
      expect(onOpen).not.toHaveBeenCalled();
      // The route has answered by now; no toast followed.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(document.querySelector("[data-toast]")).toBeNull();
    },
  );

  it("offers Mark as Unread on a chat with nothing said in it yet", async () => {
    const { row } = await renderRow(chat({ latest: undefined, unread: false }));
    expect(barOf(row).labels).toEqual([
      "Archive",
      "Mark as Unread",
      "Add to Bookmarks",
    ]);
  });

  it("raises the row's menu on a right click: the way in, the actions, and the projects", async () => {
    const { onOpen, onSetProject, openScreen, row } = await renderRow(
      chat({ unread: true }),
    );
    await userEvent.click(titleOf(row), { button: "right" });
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    expect(
      [...menu.element().querySelectorAll('[role="menuitem"]')].map(
        (item) => item.textContent,
      ),
    ).toEqual([
      "Open",
      "Open in New Tab",
      "Open in New Window",
      "Open in Split",
      "Open in New Tab Group",
      "Mark as Read",
      "Add to Bookmarks",
      "Rename",
      "Project",
      "Export as Markdown…",
      "Copy",
      "Send Feedback…",
      "Archive",
      "Delete Chat",
    ]);
    expect(onOpen).not.toHaveBeenCalled();

    await userEvent.click(
      page.getByRole("menuitem", { exact: true, name: "Open" }),
    );
    expect(onOpen).toHaveBeenCalledTimes(1);

    // The places every menu over something that opens lists, as a folder's
    // row in the side panel has them.
    await userEvent.click(titleOf(row), { button: "right" });
    await userEvent.click(
      page.getByRole("menuitem", { name: "Open in Split" }),
    );
    expect(openScreen).toHaveBeenLastCalledWith(
      expect.stringContaining("chat"),
      expect.objectContaining({ gesture: "split" }),
    );

    await userEvent.click(titleOf(row), { button: "right" });
    await userEvent.click(page.getByRole("menuitem", { name: "Archive" }));
    expect(calls.archive).toHaveBeenCalledWith(INPUT);

    await userEvent.click(titleOf(row), { button: "right" });
    await userEvent.hover(page.getByRole("menuitem", { name: "Project" }));
    const house = page.getByRole("menuitemradio", { name: "House" });
    await expect.element(house).toBeVisible();
    await userEvent.click(house);
    expect(onSetProject).toHaveBeenCalledWith("house");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("copies the chat for an agent from its Copy submenu", async () => {
    const { row } = await renderRow(chat());
    await userEvent.click(titleOf(row), { button: "right" });
    await userEvent.hover(page.getByRole("menuitem", { name: "Copy" }));
    await expect
      .element(page.getByRole("menuitem", { name: "Developer Details" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("menuitem", { name: "For an Agent" }));
    expect(calls.forAgent).toHaveBeenCalledWith(INPUT);
  });

  it("offers developer details in developer mode alone, in its color", async () => {
    developerMode.enabled = true;
    const { row } = await renderRow(chat());
    await userEvent.click(titleOf(row), { button: "right" });
    await userEvent.hover(page.getByRole("menuitem", { name: "Copy" }));
    const details = page.getByRole("menuitem", { name: "Developer Details" });
    await expect.element(details).toHaveAttribute("data-variant", "developer");
    await userEvent.click(details);
    expect(calls.developerDetails).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId }),
    );
  });

  // The click that puts a row's menu away is a click on whatever it landed
  // on: a reader who right-clicked one row and then clicked another asked to
  // open the second, and a menu that ate the click made the list feel dead.
  it("lets the click that puts one row's menu away open another row", async () => {
    const onOpen = vi.fn();
    const { rows } = await renderRows(
      [chat({ title: `${TITLE} one` }), chat({ title: `${TITLE} two` })],
      { onOpen },
    );
    const [first, second] = rows;
    if (!first || !second) {
      throw new Error("no rows");
    }
    await userEvent.click(first, { button: "right" });
    await expect.element(page.getByRole("menu")).toBeVisible();
    await userEvent.click(second);
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  // The row's controls take a click each, so the click stops at them; a
  // right click is the row's whatever is under the pointer, or the menu is
  // only there on the words.
  it("raises the row's menu on a right click on a pill, the bookmark star, and the corner's bar", async () => {
    const { onOpen, row } = await renderRow(chat({ project: "house" }));
    const menu = page.getByRole("menu");
    for (const target of [
      pillOf(row),
      row.querySelector<HTMLElement>('[aria-label="Add to Bookmarks"]'),
      row.querySelector<HTMLElement>('[aria-label="Project"]'),
      row.querySelector<HTMLElement>('[aria-label="Archive"]'),
    ]) {
      if (!target) {
        throw new Error("no target");
      }
      await userEvent.click(target, { button: "right" });
      await expect.element(menu).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.element(menu).not.toBeInTheDocument();
    }
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("marks a bookmarked row with a star past its projects, not a control", async () => {
    const store = await withChatBookmarked();
    const { rows } = await renderRows(
      [
        chat({ project: "house" }),
        chat({ id: ChatIdSchema.parse("2026-11-09-another-chat") }),
      ],
      { store },
    );
    const [bookmarked, plain] = rows;
    if (!bookmarked || !plain) {
      throw new Error("no rows");
    }
    const mark = bookmarked.querySelector('[aria-label="Bookmarked"]');
    expect(mark?.closest("button")).toBeNull();
    expect(mark?.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      pillOf(bookmarked)?.getBoundingClientRect().right ?? 0,
    );
    expect(plain.querySelector('[aria-label="Bookmarked"]')).toBeNull();
    // Removing the bookmark ends the corner's bar, over where the star stood.
    expect(barOf(bookmarked).labels.at(-1)).toBe("Remove from Bookmarks");
    await forgetChatBookmark(store);
  });

  it("puts the bar's star exactly where the bookmarked row's star stands at rest", async () => {
    const store = await withChatBookmarked();
    const { row } = await renderRow(chat({ project: "house" }), { store });
    const mark = row.querySelector('[aria-label="Bookmarked"]');
    if (!mark) {
      throw new Error("no star");
    }
    await userEvent.unhover(row);
    const resting = mark.getBoundingClientRect();
    await userEvent.hover(titleOf(row));
    const remove = actionOf(row, "Remove from Bookmarks");
    await vi.waitFor(() => {
      expect(remove.getClientRects().length).toBeGreaterThan(0);
    });
    const raised = remove.querySelector("svg")?.getBoundingClientRect();
    expect(raised?.toJSON()).toEqual(resting.toJSON());
    await userEvent.unhover(titleOf(row));
    await forgetChatBookmark(store);
  });
});
