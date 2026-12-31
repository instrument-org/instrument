import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { installWindowStubs } from "@/tests/window-stubs";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { useCommandMenuRows } from "./command-menu";
import { chatHref, newChatHref } from "@/shared/window/window-href";

/** What the window says of its tabs and groups, and what the menu asked of it. */
const shell = vi.hoisted(() => ({
  /** The tab up on the side with the keyboard. */
  active: undefined as undefined | WindowTab,
  arriveAt: vi.fn(),
  chats: [] as unknown[],
  chatTab: undefined as undefined | { group: string; id: string },
  reopenClosed: vi.fn(),
  showGroup: vi.fn(),
}));

// What a query answers, by its path; every other query stays pending.
const answers = new Map<string, unknown>();
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route, input) => {
        const answer = answers.get(route);
        return typeof answer === "function"
          ? (answer(input) as unknown)
          : answer;
      },
    },
  ),
}));

vi.mock("@/client/components/window/shell-context", () => ({
  useShell: () => ({
    goToPlace: () => undefined,
    newGroup: () => undefined,
    newTab: () => undefined,
    projects: [],
    reopenClosed: shell.reopenClosed,
    showGroup: shell.showGroup,
  }),
}));

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

vi.mock("@/client/components/window/window-tabs", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/components/window/window-tabs")
  >()),
  useWindowTabs: () => ({
    active: shell.active,
    allTabs: [] satisfies WindowTab[],
    arriveAt: shell.arriveAt,
    chatTab: () => shell.chatTab,
  }),
}));

vi.mock(
  "@/client/components/window/chat-list-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/client/components/window/chat-list-query")
    >()),
    chatListOptions: () =>
      queryOptions({
        queryFn: () => Promise.resolve(shell.chats),
        queryKey: ["chat-list"],
      }),
  }),
);

const NOW = Date.now();

function chat(slug: string, title: string, minutesAgo: number): Chat {
  return {
    archived: false,
    firstAsk: title,
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-11-14-${slug}`),
    lastUserMessageAt: NOW - minutesAgo * 60_000,
    messageCount: 0,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  };
}

const REVIEW = chat("review", "Review the wireframes", 1);
const PHONE = chat("phone", "New wireframes for the phone", 2);
const FARMERS = chat("farmers", "Farmers market plan", 3);

const openScreen = vi.fn();

/** The menu's rows for words: each heading, and each row a button named by its label. */
function MenuRows({ words }: { words: string }) {
  const { rows } = useCommandMenuRows({
    active: true,
    closeGroups: () => undefined,
    done: (run) => run,
    openPage: () => undefined,
    openScreen,
    showTab: () => undefined,
    words,
  });
  return (
    <ul>
      {rows.map((row, index) =>
        row.type === "header" ? (
          <li key={`header-${index}`}>{`# ${row.label}`}</li>
        ) : row.type === "item" ? (
          <li key={row.id}>
            <button
              onClick={() => {
                row.run();
              }}
              type="button"
            >
              {row.label}
            </button>
          </li>
        ) : null,
      )}
    </ul>
  );
}

const listed = () =>
  screen.getAllByRole("listitem").map((item) => item.textContent);

beforeEach(() => {
  shell.chats = [REVIEW, PHONE, FARMERS];
  // The person pinned a folder named wireframes; frames is a disk.
  answers.set("workspace.computer.places", {
    favorites: [
      {
        kind: "folder",
        name: "wireframes",
        path: "/Users/mac-user/wireframes",
      },
    ],
    volumes: [{ kind: "drive", name: "frames", path: "/Volumes/frames" }],
  });
  answers.set("history.live.files", [
    { at: NOW, openCount: 2, path: "/Users/mac-user/wireframe-notes.md" },
  ]);
  answers.set("workspace.computer.describe", [
    { name: "wireframe-notes.md", path: "/Users/mac-user/wireframe-notes.md" },
  ]);
  answers.set("history.searchPicks", []);
});

afterEach(() => {
  installWindowStubs();
  answers.clear();
  shell.active = undefined;
  shell.chatTab = undefined;
  vi.clearAllMocks();
});

describe("what the command menu lists first", () => {
  it("is a pinned folder the words start, over the chats that contain them", async () => {
    renderWithProviders(<MenuRows words="wire" />);

    await screen.findByRole("button", { name: "wireframe-notes.md" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "wireframes",
        "wireframe-notes.md",
        "Review the wireframes",
        "New wireframes for the phone",
        "Search the web for “wire”",
        "Start a chat",
      ]
    `);
  });

  it("is nothing promoted when the words only start a later word", async () => {
    renderWithProviders(<MenuRows words="phone" />);

    await screen.findByRole("button", { name: PHONE.title });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "New wireframes for the phone",
        "Search the web for “phone”",
        "Start a chat",
      ]
    `);
  });

  it("is what was picked for these words last time", async () => {
    answers.set("history.searchPicks", [
      { at: NOW, picked: `chat:${PHONE.id}`, typed: "wire" },
    ]);
    renderWithProviders(<MenuRows words="wire" />);

    await screen.findByRole("button", { name: "wireframe-notes.md" });
    await vi.waitFor(() => {
      expect(listed()[0]).toBe(PHONE.title);
    });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "New wireframes for the phone",
        "wireframes",
        "wireframe-notes.md",
        "Review the wireframes",
        "Search the web for “wire”",
        "Start a chat",
      ]
    `);
  });

  it("is the row run for these words, the next time they are typed", async () => {
    const { rerender } = renderWithProviders(<MenuRows words="wire" />);
    fireEvent.click(await screen.findByRole("button", { name: REVIEW.title }));

    rerender(<MenuRows words="" />);
    rerender(<MenuRows words="wire" />);

    await vi.waitFor(() => {
      expect(listed().slice(0, 2)).toEqual([REVIEW.title, "wireframes"]);
    });
  });
});

describe("a file's full name with an ending no site has", () => {
  it.each([
    // The file, over the site the same words may be.
    ["Beets.csv", ["beets.csv", "Go to beets.csv", "beets.csv.bak"]],
    // Part of its name leaves the site first.
    ["beets.cs", ["Go to beets.cs", "beets.csv", "beets.csv.bak"]],
  ])("lists first for %s", async (words, first) => {
    const paths = [
      "/Users/mac-user/beets.csv",
      "/Users/mac-user/beets.csv.bak",
    ];
    answers.set(
      "history.live.files",
      paths.map((path) => ({ at: NOW, openCount: 1, path })),
    );
    answers.set(
      "workspace.computer.describe",
      paths.map((path) => ({ name: path.split("/").at(-1), path })),
    );
    renderWithProviders(<MenuRows words={words} />);

    await screen.findByRole("button", { name: "beets.csv" });
    expect(listed().slice(0, 3)).toEqual(first);
  });
});

describe("one of the app's own pages", () => {
  it.each([
    ["chats", "Chats"],
    ["files", "Files"],
    ["browser", "Browser"],
    ["settings", "Settings"],
    ["history", "History"],
    ["bookmarks", "Bookmarks"],
    ["apps", "Apps"],
    ["what’s new", "What’s new"],
    ["extensions", "Extensions"],
    // Over New Scheduled Chat….
    ["sched", "Scheduled Chats"],
  ])("is the first row for its name, %s", async (words, title) => {
    renderWithProviders(<MenuRows words={words} />);

    await screen.findAllByRole("button", { name: title });
    expect(listed()[0]).toBe(title);
  });

  it("is listed among the pages when the words are only inside its name", async () => {
    shell.chats = [];
    renderWithProviders(<MenuRows words="mark" />);

    await screen.findByRole("button", { name: "Bookmarks" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Bookmarks",
        "Show Bookmarks Bar",
        "Search the web for “mark”",
        "Start a chat",
      ]
    `);
  });
});

describe("a part of Settings", () => {
  it("is listed among the pages by its name", async () => {
    shell.chats = [];
    renderWithProviders(<MenuRows words="providers" />);

    await screen.findByRole("button", { name: "AI providers" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "AI providers",
        "Search the web for “providers”",
        "Start a chat",
      ]
    `);
  });

  it("goes by Apps Settings beside the Apps page", async () => {
    shell.chats = [];
    renderWithProviders(<MenuRows words="apps" />);

    await screen.findByRole("button", { name: "Apps Settings" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Apps",
        "Apps Settings",
        "Suggest apps",
        "Search the web for “apps”",
        "Start a chat",
      ]
    `);
  });

  it("goes by History Settings beside the History page", async () => {
    shell.chats = [];
    renderWithProviders(<MenuRows words="history" />);

    await screen.findByRole("button", { name: "History Settings" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "History",
        "History Settings",
        "Save history",
        "Show history",
        "Clear history",
        "Search the web for “history”",
        "Start a chat",
      ]
    `);
  });
});

describe("sending feedback", () => {
  it("is a command found by its name", async () => {
    shell.chats = [];
    renderWithProviders(<MenuRows words="feedback" />);

    await screen.findByRole("button", { name: "Send Feedback…" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Send Feedback…",
        "Ask for feedback",
        "Search the web for “feedback”",
        "Start a chat",
      ]
    `);
  });
});

describe("the debug pages", () => {
  it("are not listed outside developer mode", async () => {
    shell.chats = [];
    renderWithProviders(<MenuRows words="debug" />);

    await screen.findByRole("button", { name: "Search the web for “debug”" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Search the web for “debug”",
        "Start a chat",
      ]
    `);
  });
});

describe("a name one wrong letter away", () => {
  it("is found when the words find nothing as typed", async () => {
    renderWithProviders(<MenuRows words="wirefarmes" />);

    await screen.findByRole("button", { name: "wireframes" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "wireframes",
        "Review the wireframes",
        "New wireframes for the phone",
        "Search the web for “wirefarmes”",
        "Start a chat",
      ]
    `);
  });

  it("is left out when they find something", async () => {
    renderWithProviders(<MenuRows words="farme" />);

    await screen.findByRole("button", { name: FARMERS.title });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Farmers market plan",
        "Search the web for “farme”",
        "Start a chat",
      ]
    `);
  });
});

describe("an archived chat", () => {
  it("is not listed", async () => {
    shell.chats = [REVIEW, { ...PHONE, archived: true }, FARMERS];
    renderWithProviders(<MenuRows words="wireframes" />);

    await screen.findByRole("button", { name: REVIEW.title });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "wireframes",
        "Review the wireframes",
        "Search the web for “wireframes”",
        "Start a chat",
      ]
    `);
  });
});

describe("archived chats alone", () => {
  it("are counted among the best matches", async () => {
    shell.chats = [{ ...FARMERS, archived: true }];
    renderWithProviders(<MenuRows words="farmers" />);

    await screen.findByRole("button", { name: "1 archived chat" });
    expect(listed()[0]).toBe("1 archived chat");
  });
});

describe("words said in an archived chat", () => {
  const saidIn = (...order: Chat[]) => {
    // As the index answers: the phrase, in whichever chats asked about have
    // it, ends the search before words said apart.
    answers.set(
      "workspace.chats.findMessages",
      ({ chatIds }: { chatIds?: string[] }) =>
        order
          .filter(({ id }) => chatIds?.includes(id) ?? true)
          .slice(0, 1)
          .map(({ id }) => ({
            at: NOW,
            chatId: id,
            excerpt: [{ isMatch: true, text: "quarterly budget" }],
          })),
    );
  };

  it("count it where no other chat has them", async () => {
    const archived = { ...FARMERS, archived: true };
    shell.chats = [REVIEW, archived];
    saidIn(archived);
    renderWithProviders(<MenuRows words="quarterly budget" />);

    await screen.findByRole("button", { name: "1 archived chat" });
    expect(listed()[0]).toBe("1 archived chat");
  });

  it("never hide a chat that is not archived", async () => {
    const archived = { ...FARMERS, archived: true };
    shell.chats = [REVIEW, archived];
    saidIn(archived, REVIEW);
    renderWithProviders(<MenuRows words="quarterly budget" />);

    await screen.findByRole("button", { name: REVIEW.title });
    expect(listed()[0]).toBe(REVIEW.title);
  });
});

describe("more than the menu has room for", () => {
  it("leaves the last place to a chat the words were said in", async () => {
    const plans = Array.from({ length: 12 }, (_, index) =>
      chat(`plan-${index}`, `Plan ${index + 1} for the garden`, index),
    );
    const seeds = chat("seeds", "Seed order", 90);
    shell.chats = [...plans, seeds];
    answers.set("workspace.chats.findMessages", [
      {
        at: NOW,
        chatId: seeds.id,
        excerpt: [{ isMatch: true, text: "garden" }],
      },
    ]);
    renderWithProviders(<MenuRows words="garden" />);

    await screen.findByRole("button", { name: "Seed order" });
    expect(listed()).toEqual([
      ...plans.slice(0, 8).map((plan) => plan.title),
      "Seed order",
      "Search the web for “garden”",
      "Start a chat",
    ]);
  });
});

describe("the command menu with nothing typed", () => {
  it("lists the chats talked to last, newest first, then All chats and a few commands", async () => {
    renderWithProviders(<MenuRows words="" />);

    await screen.findByRole("button", { name: FARMERS.title });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "# Recent chats",
        "Review the wireframes",
        "New wireframes for the phone",
        "Farmers market plan",
        "All chats",
        "New Tab Group",
        "New Tab",
        "Settings",
      ]
    `);
  });
});

describe("a chat's row in the command menu", () => {
  it("brings up the open group the chat is in", async () => {
    shell.chatTab = { group: "roofer", id: "chat-tab" };
    renderWithProviders(<MenuRows words="farmers" />);
    fireEvent.click(await screen.findByRole("button", { name: FARMERS.title }));

    expect(shell.arriveAt.mock.calls).toEqual([["chat-tab"]]);
    expect(shell.showGroup.mock.calls).toEqual([["roofer", {}]]);
    expect(openScreen).not.toHaveBeenCalled();
  });

  it.each<[string, WindowTab, "here" | "newGroup"]>([
    [
      "opens a chat in no group as a tab group of its own over a chat",
      {
        href: chatHref(REVIEW.id),
        id: "review-tab",
        kind: "screen",
      },
      "newGroup",
    ],
    [
      "opens a chat in no group in place of a blank new tab",
      { href: newChatHref(), id: "new-tab", kind: "screen" },
      "here",
    ],
  ])("%s", async (_label, active, place) => {
    shell.active = active;
    renderWithProviders(<MenuRows words="farmers" />);
    fireEvent.click(await screen.findByRole("button", { name: FARMERS.title }));

    expect(shell.showGroup).not.toHaveBeenCalled();
    expect(openScreen.mock.calls).toEqual([[chatHref(FARMERS.id), place]]);
  });
});

describe("a chat the words were said in", () => {
  it("is listed after the names the words find, unless a row has it by its title", async () => {
    const seeds = chat("seeds", "Garden plan", 90);
    shell.chats = [FARMERS, seeds];
    answers.set(
      "workspace.chats.findMessages",
      [FARMERS, seeds].map(({ id }) => ({
        at: NOW,
        chatId: id,
        excerpt: [
          { isMatch: false, text: "Ask at the " },
          { isMatch: true, text: "market" },
        ],
      })),
    );
    renderWithProviders(<MenuRows words="market" />);

    await screen.findByRole("button", { name: "Garden plan" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Farmers market plan",
        "Garden plan",
        "Search the web for “market”",
        "Start a chat",
      ]
    `);
  });
});

describe("a chat the words are not in the title of", () => {
  it("is found by its first message, as the chat list finds it", async () => {
    shell.chats = [
      { ...FARMERS, firstAsk: "Find a stall for the heirloom tomatoes" },
    ];
    renderWithProviders(<MenuRows words="heirloom" />);

    await screen.findByRole("button", { name: "Farmers market plan" });
    expect(listed()).toMatchInlineSnapshot(`
      [
        "Farmers market plan",
        "Search the web for “heirloom”",
        "Start a chat",
      ]
    `);
  });
});
