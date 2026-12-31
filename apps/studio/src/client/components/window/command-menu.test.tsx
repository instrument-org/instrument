import { chatsAskAtom } from "@/client/components/window/chats-ask";
import { pageRequestAtom } from "@/client/atoms/page-requests";
import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { renderWithDefaultStore, renderWithProviders } from "@/tests/render";
import { getDefaultStore } from "jotai";
import { installWindowStubs } from "@/tests/window-stubs";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileAddressOf } from "@/shared/bookmark-address";
import { folderHref } from "@/shared/computer-href";
import { type WindowTab } from "@/shared/window/window-tab";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCommandMenuRows } from "./command-menu";
import { seedWindowTabsAtom } from "./window-tabs";

// Nothing is at any path the menu looks for.
vi.mock("@/client/lib/locate-typed-path", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/locate-typed-path")>()),
  locateTypedPath: (path: { shown: string }) =>
    Promise.resolve({ kind: "missing", path: path.shown }),
}));

vi.mock("@/client/hooks/use-developer-mode", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/hooks/use-developer-mode")
  >()),
  useDeveloperMode: () => true,
}));

// What a query answers, by its path, or a function of its input that does;
// every other query stays pending.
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

// The closes each reopen asked for, by id.
const reopened: string[] = [];
vi.mock("@/client/components/window/shell-context", () => ({
  useShell: () => ({
    goToPlace: () => undefined,
    newGroup: () => undefined,
    newTab: () => undefined,
    projects: [],
    reopenClosed: (id: string) => {
      reopened.push(id);
    },
  }),
}));

// What this window closed lately, newest first.
const closedLately: { id: string; tab: WindowTab; tabCount: number }[] = [];
vi.mock(
  "@/client/components/window/window-space-menu",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/client/components/window/window-space-menu")
    >()),
    useRecentlyClosed: () => closedLately,
  }),
);

// The store's own derived atoms read its real `bookmarksAtom`, so the
// paths kept are derived again from these.
vi.mock("@/client/bookmarks/store", async (importOriginal) => {
  const { atom } = await import("jotai");
  const { keptPaths } = await import("@/shared/bookmark-address");
  const bookmarksAtom = atom([
    { title: "Weather Radar", url: "https://radar.example.com/" },
    { title: "Settings › Memory", url: "instrument://settings/memory" },
    {
      title: "Tax Returns",
      url: fileAddressOf(join(tmpdir(), "Tax Returns"), { isFolder: true }),
    },
  ]);
  return {
    ...(await importOriginal<typeof import("@/client/bookmarks/store")>()),
    bookmarksAtom,
    keptPathsAtom: atom((get) => keptPaths(get(bookmarksAtom))),
  };
});

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

function setPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(window, "electron", {
    configurable: true,
    value: { process: { platform } },
  });
}

/** Every tab Settings could have, by its title, each looked for by name. */
const SETTINGS_TITLES = [
  "General",
  "Account",
  "AI providers",
  "Apps",
  "Permissions",
  "Storage",
  "History",
  "Developer",
];

/** The Settings tab the menu finds for its title, by its label. */
function SettingsTabRow({ words }: { words: string }) {
  const { rows } = useCommandMenuRows({
    active: true,
    closeGroups: () => undefined,
    done: (run) => run,
    openPage: () => undefined,
    openScreen: () => undefined,
    showTab: () => undefined,
    words,
  });
  return rows.map((row) =>
    row.type === "item" &&
    row.detail === "Settings" &&
    (row.label === words || row.label === `${words} Settings`) ? (
      <li key={row.id}>{row.label}</li>
    ) : null,
  );
}

function SettingsTabRows() {
  return (
    <ul>
      {SETTINGS_TITLES.map((title) => (
        <SettingsTabRow key={title} words={title} />
      ))}
    </ul>
  );
}

const listed = () =>
  screen
    .queryAllByRole("listitem")
    .map((item) => item.textContent)
    .sort();

afterEach(() => {
  installWindowStubs();
  answers.clear();
  getDefaultStore().set(commandMenuOpenAtom, false);
});

// The tabs the menu finds are the ones the Settings sidebar lists, so none
// opens a page the sidebar would not show.
describe("Settings tabs in the command menu in developer mode", () => {
  it.each(["darwin", "win32", "linux"] as const)("on %s", (platform) => {
    setPlatform(platform);
    renderWithProviders(<SettingsTabRows />);

    expect(listed()).toEqual(
      [
        "Account",
        "Apps Settings",
        "History Settings",
        "Developer",
        "Permissions",
        "AI providers",
        "Storage",
      ].sort(),
    );
  });
});

/** The menu's rows for words, each section's label and each row a button that runs it. */
function MenuRows({
  openScreen = () => undefined,
  words,
}: {
  openScreen?: (href: string) => void;
  words: string;
}) {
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
          <li key={`header-${index}`}>{row.label}</li>
        ) : row.type === "item" ? (
          <li
            data-bookmarked={row.isBookmarked}
            data-where={row.detail}
            key={row.id}
          >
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

describe("the debug pages in the command menu in developer mode", () => {
  it("are one row among the pages, for their index", async () => {
    renderWithProviders(<MenuRows words="debug" />);

    await screen.findByRole("button", { name: "Debug Pages" });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Debug Pages",
          "Search the web for “debug”",
          "Start a chat",
        ]
      `);
  });
});

// What a Return on a path found is the answer to that Return alone: the
// same words typed again later are a new ask, not the old answer.
describe("a path the command menu found nothing at", () => {
  it("says so until the words change, and not when they come back", async () => {
    const { rerender } = renderWithProviders(<MenuRows words="/nowhere/x" />);
    fireEvent.click(screen.getByRole("button", { name: "/nowhere/x" }));
    expect(await screen.findByText("Can’t find “/nowhere/x”")).toBeTruthy();

    rerender(<MenuRows words="/nowhere/" />);
    rerender(<MenuRows words="/nowhere/x" />);

    expect(screen.queryByText("Can’t find “/nowhere/x”")).toBeNull();
    expect(screen.getByRole("button", { name: "/nowhere/x" })).toBeTruthy();
  });
});

describe("a path the command menu is still looking for", () => {
  it.each([
    ["opens once found", "/Users/nowhere/x.md", 1],
    ["is called off by other words", "/Users/nowhere/y.md", 0],
  ])("%s", async (_what, next, opens) => {
    const openScreen = vi.fn<(href: string) => void>();
    const { rerender } = renderWithProviders(
      <MenuRows openScreen={openScreen} words="/Users/nowhere/x.md" />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "/Users/nowhere/x.md" }),
    );
    rerender(<MenuRows openScreen={openScreen} words={next} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(openScreen).toHaveBeenCalledTimes(opens);
  });
});

// Folders are the Files sidebar's, found by name; a page bookmarked is
// listed once, as a bookmark, however often it was visited.
describe("folders and bookmarks in the command menu", () => {
  it("finds the sidebar's folders by name", async () => {
    answers.set("workspace.computer.places", {
      favorites: [
        {
          kind: "output",
          name: "Instrument",
          path: "/Users/mac-user/Instrument",
        },
        {
          kind: "folder",
          name: "Documents",
          path: "/Users/mac-user/Documents",
        },
      ],
      volumes: [
        { kind: "drive", name: "Backup Disk", path: "/Volumes/Backup Disk" },
      ],
    });
    renderWithProviders(<MenuRows words="doc" />);

    expect(
      await screen.findByRole("button", { name: "Documents" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("listitem")[0]?.textContent).toBe("Documents");
    expect(screen.queryByRole("button", { name: "Backup Disk" })).toBeNull();
  });

  it("lists a bookmarked page once, over the pages visited", async () => {
    answers.set("history.live.recent", [
      {
        favicon: undefined,
        title: "Weather Radar",
        url: "https://radar.example.com/",
      },
      {
        favicon: undefined,
        title: "Weather Today",
        url: "https://today.example.com/",
      },
    ]);
    renderWithProviders(<MenuRows words="weather" />);

    await screen.findByRole("button", { name: "Weather Today" });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Weather Radar",
          "Weather Today",
          "Search the web for “weather”",
          "Start a chat",
        ]
      `);
  });
});

describe("rows that would read the same", () => {
  it("are one: a page at the same site by the same title, and an app over its website", async () => {
    answers.set("workspace.apps.live.list", {
      apps: [
        {
          connectedHere: true,
          connections: [],
          home: "https://mail.example.com/",
          icon: undefined,
          look: { color: "#007fc3", isChosen: false },
          name: "Postbox",
          slug: "postbox",
          status: "connected",
          type: "web",
        },
      ],
      commandLines: [],
      invalid: [],
      toSetUp: [],
    });
    answers.set(
      "history.live.recent",
      [
        ["Postbox", "https://mail.example.com/u/1"],
        ["Postbox inbox", "https://mail.example.com/a"],
        ["Postbox inbox", "https://mail.example.com/b"],
        ["Postbox inbox", "https://mail.example.org/"],
      ].map(([title, url]) => ({ favicon: undefined, title, url })),
    );
    renderWithProviders(<MenuRows words="postbox" />);

    await screen.findByRole("button", { name: "Postbox" });
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Postbox",
      "Postbox inbox",
      "Postbox inbox",
      "Search the web for “postbox”",
      "Start a chat",
    ]);
  });
});

describe("an app whose website a tab is on", () => {
  const APP = {
    connectedHere: true,
    connections: [],
    home: "https://mail.example.com/",
    icon: undefined,
    look: { color: "#007fc3", isChosen: false },
    name: "Postbox",
    slug: "postbox",
    status: "connected",
    type: "web",
  };
  const onPage = (id: string, url: string): WindowTab => ({
    group: "mail",
    id,
    kind: "page",
    openedAt: 0,
    url,
  });
  const openPage = vi.fn();
  const showTab = vi.fn();
  function AppRow() {
    const { rows } = useCommandMenuRows({
      active: true,
      closeGroups: () => undefined,
      done: (run) => run,
      openPage,
      openScreen: () => undefined,
      showTab,
      words: "postbox",
    });
    const row = rows.find(
      (each) => each.type === "item" && each.id === "app:postbox",
    );
    return row?.type === "item" ? (
      <>
        <button
          onClick={() => {
            row.run();
          }}
          type="button"
        >
          {row.switches ? "goes to its tab" : "opens it"}
        </button>
        <button
          onClick={() => {
            row.run("newTab");
          }}
          type="button"
        >
          new tab
        </button>
      </>
    ) : null;
  }
  function renderRow(apps: object[], tabs: WindowTab[]) {
    openPage.mockClear();
    showTab.mockClear();
    answers.set("workspace.apps.live.list", {
      apps,
      commandLines: [],
      invalid: [],
      toSetUp: [],
    });
    getDefaultStore().set(seedWindowTabsAtom, { activeByGroup: {}, tabs });
    renderWithDefaultStore(<AppRow />);
  }
  afterEach(() => {
    vi.restoreAllMocks();
    getDefaultStore().set(seedWindowTabsAtom, { activeByGroup: {}, tabs: [] });
  });

  it("goes to that tab wherever on the site it is, and opens another in a new tab", async () => {
    const inbox = onPage("inbox", "https://mail.example.com/u/2/letter");
    renderRow([APP], [onPage("other", "https://example.org/"), inbox]);

    fireEvent.click(
      await screen.findByRole("button", { name: "goes to its tab" }),
    );
    expect(showTab).toHaveBeenCalledWith(inbox);
    expect(openPage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "new tab" }));
    expect(openPage).toHaveBeenCalledWith(APP.home, "newTab");
  });

  it("matches the tabs to the apps once, however many rows are apps' and whatever is typed next", async () => {
    const names = Array.from({ length: 8 }, (_, index) => `postbox-${index}`);
    const urls = names.map((name) => `https://${name}.example/`);
    const tabs = urls.map((url, index) => onPage(`tab-${index}`, url));
    answers.set("workspace.apps.live.list", {
      apps: names.map((name) => ({
        ...APP,
        home: `https://app.${name}.example/`,
        name,
        slug: name,
      })),
      commandLines: [],
      invalid: [],
      toSetUp: [],
    });
    getDefaultStore().set(seedWindowTabsAtom, { activeByGroup: {}, tabs });
    const parse = vi.spyOn(URL, "parse");
    const canParse = vi.spyOn(URL, "canParse");
    const tabParses = () =>
      [...parse.mock.calls, ...canParse.mock.calls].filter(
        ([address]) => address === urls[3],
      ).length;
    const { rerender } = renderWithDefaultStore(<MenuRows words="postbo" />);
    await screen.findByRole("button", { name: "postbox-0" });
    expect(tabParses()).toBeLessThan(names.length);
    parse.mockClear();
    canParse.mockClear();
    rerender(<MenuRows words="postbox" />);
    await screen.findByRole("button", { name: "postbox-0" });
    expect(tabParses()).toBe(0);
  });

  it("opens the site where a second account of the service shares it", async () => {
    renderRow(
      [APP, { ...APP, name: "Postbox work", slug: "postbox-work" }],
      [onPage("inbox", "https://mail.example.com/u/2")],
    );

    fireEvent.click(await screen.findByRole("button", { name: "opens it" }));
    expect(showTab).not.toHaveBeenCalled();
    expect(openPage).toHaveBeenCalledWith(APP.home, "here");
  });
});

it("lists a part of Settings once when it is bookmarked too", async () => {
  renderWithProviders(<MenuRows words="memory" />);

  await screen.findByRole("button", { name: "Memory" });
  expect(
    screen.queryByRole("button", { name: "Settings › Memory" }),
  ).toBeNull();
});

it("leaves a setting named as a command to the command", async () => {
  renderWithProviders(<MenuRows words="check for updates" />);

  await screen.findByRole("button", { name: "Check for Updates" });
  expect(
    screen.queryByRole("button", { name: "Check for updates" }),
  ).toBeNull();
});

it("lists Instrument's own page before a visited site's page of the same name", async () => {
  answers.set("history.live.recent", [
    {
      favicon: undefined,
      at: Date.now(),
      title: "Settings",
      url: "https://mail.example.com/settings",
      visitCount: 9,
    },
  ]);
  const { container } = renderWithProviders(<MenuRows words="settings" />);

  await waitFor(() => {
    expect(screen.getAllByRole("button", { name: "Settings" })).toHaveLength(2);
  });
  expect(
    [...container.querySelectorAll("li")]
      .filter((item) => item.textContent === "Settings")
      .map((item) => item.dataset.where),
  ).toEqual([undefined, "mail.example.com"]);
});

describe("a folder kept as a bookmark", () => {
  it("is found as a folder, opening in Files, marked bookmarked", async () => {
    const opened: string[] = [];
    renderWithProviders(
      <MenuRows openScreen={(href) => opened.push(href)} words="tax" />,
    );

    const row = await screen.findByRole("button", { name: "Tax Returns" });
    expect(row.parentElement?.dataset.bookmarked).toBe("true");
    fireEvent.click(row);
    expect(opened).toEqual([folderHref(join(tmpdir(), "Tax Returns"))]);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Tax Returns",
          "Search the web for “tax”",
          "Start a chat",
        ]
      `);
  });
});

describe("a page visited before the recent ones", () => {
  it("is found by the words in its title", async () => {
    answers.set("history.live.find", [
      {
        at: 1,
        title: "Lantern Festival Tickets",
        typedCount: 0,
        url: "https://lanterns.example.com/",
        visitCount: 1,
      },
    ]);
    renderWithProviders(<MenuRows words="lantern" />);

    await screen.findByRole("button", { name: "Lantern Festival Tickets" });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Lantern Festival Tickets",
          "Search the web for “lantern”",
          "Start a chat",
        ]
      `);
    answers.delete("history.live.find");
  });

  it("is found by a title longer than the eight words history takes", async () => {
    const title = "How to Fold a Paper Crane in Ten Easy Steps";
    answers.set("history.live.find", ({ words }: { words: string[] }) => {
      if (words.length > 8) {
        throw new Error("Input validation failed");
      }
      return [
        {
          at: 1,
          title,
          typedCount: 0,
          url: "https://cranes.example.com/",
          visitCount: 1,
        },
      ];
    });
    renderWithProviders(<MenuRows words={title.toLowerCase()} />);

    expect(await screen.findByRole("button", { name: title })).toBeTruthy();
    answers.delete("history.live.find");
  });
});

describe("a row of Settings", () => {
  it("is found from three letters that start a word of it, and opens Settings at it", async () => {
    const { rerender } = renderWithDefaultStore(<MenuRows words="zo" />);
    await screen.findByRole("button", { name: "Start a chat" });
    expect(screen.queryByRole("button", { name: "Text size" })).toBeNull();

    rerender(<MenuRows words="zoo" />);
    fireEvent.click(await screen.findByRole("button", { name: "Text size" }));

    expect(getDefaultStore().get(pageRequestAtom)).toEqual({
      settings: { setting: "zoom", tab: "General" },
    });
    getDefaultStore().set(pageRequestAtom, null);
  });
});

describe("a tab group closed lately", () => {
  it("is found by its title and reopened whole", async () => {
    closedLately.push({
      id: "closed-1",
      tab: {
        id: "tab-1",
        kind: "page",
        openedAt: 1,
        title: "Garden Planting Calendar",
        url: "https://garden.example.com/",
      },
      tabCount: 3,
    });
    renderWithProviders(<MenuRows words="planting" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Garden Planting Calendar" }),
    );
    expect(reopened).toEqual(["closed-1"]);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Garden Planting Calendar",
          "Search the web for “planting”",
          "Start a chat",
        ]
      `);
    closedLately.length = 0;
    reopened.length = 0;
  });
});

describe("the command menu with nothing typed", () => {
  it("lists All chats with no heading when no other chat is recent, then a few commands", async () => {
    renderWithProviders(<MenuRows words="" />);

    await screen.findByRole("button", { name: "All chats" });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "All chats",
          "New Tab Group",
          "New Tab",
          "Settings",
        ]
      `);
  });
});

describe("All chats in the empty command menu", () => {
  it("shows every chat in the side panel", async () => {
    renderWithProviders(<MenuRows words="" />);
    fireEvent.click(await screen.findByRole("button", { name: "All chats" }));

    expect(getDefaultStore().get(chatsAskAtom)).toEqual({});
    expect(getDefaultStore().get(pageRequestAtom)).toBeNull();
    getDefaultStore().set(chatsAskAtom, null);
  });
});

// A built-in page the menu lists opens as every command opens one
// (`BuiltInPageOpener`): a new tab after the tab up, or the tab already
// showing it brought forward, never in place of the tab up.

describe("built-in pages in the command menu", () => {
  it.each([
    ["History", "/activity"],
    ["Help", "/help"],
    ["What’s new", "/help/whats-new"],
    ["Extensions", "/extensions"],
  ])("asks for %s as a built-in page", (label, href) => {
    const openScreen = vi.fn();
    function Rows() {
      const { rows } = useCommandMenuRows({
        active: true,
        closeGroups: () => undefined,
        done: (run) => run,
        openPage: () => undefined,
        openScreen,
        showTab: () => undefined,
        words: label.toLowerCase(),
      });
      const row = rows.find(
        (each) => each.type === "item" && each.label === label,
      );
      return row?.type === "item" ? (
        <button
          onClick={() => {
            row.run();
          }}
          type="button"
        >
          {row.label}
        </button>
      ) : null;
    }
    renderWithProviders(<Rows />);
    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(getDefaultStore().get(pageRequestAtom)).toEqual({ href });
    expect(openScreen).not.toHaveBeenCalled();
    getDefaultStore().set(pageRequestAtom, null);
  });
});
