import { renderInBrowser } from "@/tests/render-browser";
import { installWindowStubs } from "@/tests/window-stubs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { useSetAtom } from "jotai";
import { useEffect } from "react";

import { Omnibar } from "./omnibar";
import { focusHomeIn } from "@/client/lib/keyboard-home";
import { fileHref } from "@/shared/computer-href";
import { editField } from "./omnibar-field";
import { seedWindowTabsAtom } from "./window-tabs";
import { ShellContext, type WindowShell } from "./shell-context";

/** What each folder's listing answers, by its path; every other folder stays loading. */
const listings = vi.hoisted(() => new Map<string, unknown>());
/** What other queries answer, by their procedure's path. */
const answers = vi.hoisted(() => new Map<string, unknown>());
/** The tabs the field brought up, by id. */
const shownTabs = vi.hoisted(() => vi.fn((_id: string) => true));
/** The pages the field opened through the window, with where it asked. */
const openedPages = vi.hoisted(() => vi.fn());
/** The procedures called outright, by path, with their input. */
const calls = vi.hoisted(() =>
  vi.fn((_path: string, _input: unknown) => undefined),
);

vi.mock("@/client/rpc/client", async () => {
  const { fakeRpcClient } = await import("@/tests/rpc-client");
  const folderAt = (input: unknown) =>
    typeof input === "object" &&
    input !== null &&
    "path" in input &&
    typeof input.path === "string"
      ? listings.get(input.path)
      : undefined;
  return {
    rpcClient: fakeRpcClient(
      {},
      {
        call: (route, input) => {
          calls(route, input);
          const folder = folderAt(input);
          // A folder's live listing answers with the folder whole, then nothing more.
          return route === "workspace.computer.live.list" &&
            folder !== undefined
            ? (async function* () {
                yield await Promise.resolve({ folder, kind: "snapshot" });
              })()
            : undefined;
        },
        query: (route, input) =>
          answers.get(route) ??
          (route === "workspace.computer.list" ? folderAt(input) : undefined),
      },
    ),
  };
});

// Nothing is at any path the field looks for but this book.
vi.mock("@/client/lib/locate-typed-path", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/locate-typed-path")>()),
  locateTypedPath: (path: { shown: string; written: string }) =>
    Promise.resolve(
      path.written === "/Users/casey/book.pdf"
        ? { kind: "file", path: path.written }
        : { kind: "missing", path: path.shown },
    ),
}));

vi.mock("@/client/bookmarks/store", async (importOriginal) => {
  const { atom } = await import("jotai");
  return {
    ...(await importOriginal<typeof import("@/client/bookmarks/store")>()),
    bookmarksAtom: atom([
      {
        id: "radar",
        order: 1,
        title: "Weather Radar",
        url: "https://radar.example.com/",
      },
    ]),
  };
});

vi.mock("./context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./context")>()),
  useWindow: () => ({ openPage: openedPages, showTab: shownTabs }),
}));

/** What each row says, without the site's initial, drawn once its icon is known to be missing. */
function rowsShown() {
  return page
    .getByRole("option")
    .elements()
    .map((row) => {
      const text = row.cloneNode(true) as Element;
      for (const icon of text.querySelectorAll("svg")) {
        icon.remove();
      }
      return text.textContent;
    });
}

afterEach(() => {
  listings.clear();
  answers.clear();
  shownTabs.mockClear();
  openedPages.mockClear();
  calls.mockClear();
  installWindowStubs();
});

// A page is drawn on the body above the tab's tree (`browser-pool.ts`), so
// rows drawn inside a tab whose frame is its own stacking context go under
// the page whatever their z-index.
describe("the rows over a page", () => {
  it("stand over a page shown under the field", async () => {
    await renderInBrowser(
      <div className="relative isolate">
        <div className="relative h-7">
          <Omnibar location={{ kind: "newTab" }} />
        </div>
      </div>,
    );
    // A guest as the pool shows one: fixed on the body, on layer zero.
    const guest = document.createElement("div");
    Object.assign(guest.style, {
      height: "100vh",
      left: "0",
      position: "fixed",
      top: "28px",
      width: "100vw",
      zIndex: "0",
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.append(guest);
    try {
      await userEvent.fill(page.getByRole("combobox"), "weather");
      const rows = page.getByRole("listbox").element();
      const box = rows.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      expect(rows.contains(hit)).toBe(true);
    } finally {
      guest.remove();
    }
  });
});

it("lists rows as wide as the field", async () => {
  await renderInBrowser(
    <div style={{ width: 400 }}>
      <Omnibar location={{ kind: "newTab" }} />
    </div>,
  );
  await userEvent.fill(page.getByRole("combobox"), "weather");
  const field = page.getByRole("combobox").element();
  const rows = page.getByRole("listbox").element().getBoundingClientRect();
  expect(rows.width).toBeLessThanOrEqual(400);
  expect(rows.width).toBeGreaterThanOrEqual(
    field.getBoundingClientRect().width,
  );
});

// What a Return on a path found is the answer to that Return alone: the
// same words typed again later are a new ask, not the old answer.
describe("a path the field found nothing at", () => {
  it("says so until the words change, and not when they come back", async () => {
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    const field = page.getByRole("combobox");
    const notice = page.getByText("Can’t find “/nowhere/x”");

    await userEvent.fill(field, "/nowhere/x");
    await userEvent.keyboard("{Enter}");
    await expect.element(notice).toBeVisible();

    await userEvent.fill(field, "/nowhere/");
    await expect.element(notice).not.toBeInTheDocument();
    await userEvent.fill(field, "/nowhere/x");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent("/nowhere/x");
    await expect.element(notice).not.toBeInTheDocument();
  });
});

// A new tab's page already shows the bookmarks, so its field pressed with
// nothing typed lists none of them again.
// A tab opened across the split while a reply is being written leaves the
// caret in the reply as its field arrives, and the side taking the keyboard
// asks for its home.
it("takes the keyboard its side is given on a new tab", async () => {
  await renderInBrowser(
    <div data-app-tab-active>
      <textarea aria-label="Reply" />
      <div data-group-side="1" data-keyboard>
        <Omnibar location={{ kind: "newTab" }} />
      </div>
    </div>,
  );
  await userEvent.click(page.getByRole("textbox", { name: "Reply" }));
  const side = document.querySelector<HTMLElement>("[data-group-side]");
  if (!side) {
    throw new Error("fixture missing");
  }

  focusHomeIn(side);

  await expect
    .element(page.getByRole("combobox", { name: "Search or enter address" }))
    .toHaveFocus();
});

describe("a new tab's field pressed with nothing typed", () => {
  it("lists nothing", async () => {
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    const field = page.getByRole("combobox");
    const box = field.element();
    if (box instanceof HTMLInputElement) {
      editField(box);
    }

    await expect.element(field).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("weather");
    await expect
      .element(page.getByRole("option", { name: /Weather Radar/ }))
      .toMatchTextContent("Weather Radarradar.example.com");
  });
});

// The same row the command menu and a new tab offer, in the same words.
describe("words the field searches the web for", () => {
  it.each([
    [{ kind: "newTab" } as const, "rust borrow checker"],
    [{ kind: "page", url: "https://example.org/" } as const, "rust borrow"],
  ])("are offered as a web search on %o", async (location, words) => {
    await renderInBrowser(<Omnibar location={location} />);

    await userEvent.fill(page.getByRole("combobox"), words);

    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(new RegExp(`^Search the web for “${words}”↩$`));
  });

  it("is offered after a path with nothing at it", async () => {
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    await userEvent.fill(page.getByRole("combobox"), "/nowhere/x");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(/^Search the web for “\/nowhere\/x”↩$/);
  });
});

// A path's names say the folder they are in, which no page's own place
// stands for, and read the same from every page.
describe("a folder's names a whole path reaches", () => {
  it.each([
    ["C:\\Users\\Public\\Documents", "DocumentsPublic"],
    ['"C:\\Users\\Public\\Documents"', "DocumentsPublic"],
    ["C:\\Users\\casey\\Doc", "Documentscasey"],
  ])("say where they are for %s", async (typed, row) => {
    Object.defineProperty(window, "electron", {
      configurable: true,
      value: { process: { platform: "win32" } },
    });
    Object.defineProperty(window, "api", {
      configurable: true,
      value: { homeDir: "C:\\Users\\casey" },
    });
    for (const folder of ["C:\\Users\\Public", "C:\\Users\\casey"]) {
      listings.set(folder, {
        entries: [
          {
            kind: "folder",
            name: "Documents",
            path: `${folder}\\Documents`,
          },
        ],
        kind: "listing",
        path: folder,
        total: 1,
        truncated: false,
      });
    }
    await renderInBrowser(
      <Omnibar location={{ kind: "folder", path: "C:\\Users\\casey" }} />,
    );

    await userEvent.fill(page.getByRole("combobox"), typed);

    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(row);
  });
});

it("opens a file at the page its typed address names", async () => {
  listings.set("/Users/casey", {
    entries: [
      { kind: "file", name: "book.pdf", path: "/Users/casey/book.pdf" },
    ],
    kind: "listing",
    path: "/Users/casey",
    total: 1,
    truncated: false,
  });
  const visited = vi.fn();
  await renderInBrowser(
    <Omnibar location={{ kind: "newTab" }} onVisit={visited} />,
  );
  await userEvent.fill(
    page.getByRole("combobox"),
    "file:///Users/casey/book.pdf#page=3",
  );
  await expect.element(page.getByRole("option").first()).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => visited.mock.calls)
    .toEqual([[fileHref("/Users/casey/book.pdf", { place: "#page=3" })]]);
});

// Pressed, the field holds what a browser would show for the page as it
// stands now, so what is copied from it opens there; that address is the
// place, not words typed, so it asks for nothing.
describe("a page's file pressed into", () => {
  it("holds the page's address as it stands, selected whole", async () => {
    const shown = "file:///Users/casey/w.html";
    const live = `${shown}?frame=2`;
    await renderInBrowser(
      <Omnibar
        initial={shown}
        liveAddress={() => live}
        location={{
          asPage: true,
          kind: "file",
          name: "w.html",
          path: "/Users/casey/w.html",
        }}
        resting={<span>w.html</span>}
      />,
    );
    const field = page.getByRole("combobox");
    // Out of the pointer's way while the place rests over it; the row hands
    // it the caret on a press, as here.
    const box = field.element();
    if (box instanceof HTMLInputElement) {
      editField(box);
    }

    await expect.element(field).toHaveValue(live);
    expect(
      box instanceof HTMLInputElement && [box.selectionStart, box.selectionEnd],
    ).toEqual([0, live.length]);
    await expect.element(field).toHaveAttribute("aria-expanded", "false");
  });
});

describe("Return over a site's own address", () => {
  it("loads the site again and gives the field back", async () => {
    const url = "https://seeds.example/orders";
    const loaded = vi.fn();
    await renderInBrowser(
      <Omnibar
        initial={url}
        location={{ kind: "page", url }}
        onSite={loaded}
        resting={<span>{url}</span>}
      />,
    );
    const field = page.getByRole("combobox");
    const box = field.element();
    if (box instanceof HTMLInputElement) {
      editField(box);
    }
    await userEvent.fill(field, url);
    await userEvent.keyboard("{Enter}");

    expect(loaded.mock.calls).toEqual([[url]]);
    await expect.element(field).not.toHaveFocus();
  });
});

// What the tab shows decides nothing about what words mean, so a folder, a
// file and the app's own pages read them as a site's tab does.
describe("words typed over any place", () => {
  const places = [
    ["a site", { kind: "page", url: "https://example.org/" }],
    ["a folder", { kind: "folder", path: "/Users/casey" }],
    ["a file", { kind: "file", name: "w.csv", path: "/Users/casey/w.csv" }],
    ["Settings", { kind: "builtin", part: "Providers", screen: "settings" }],
    ["Apps", { kind: "apps" }],
    ["a chat", { kind: "chat", title: "Trip to Lisbon" }],
  ] as const;

  it.each(places)("open an address from %s", async (_, location) => {
    await renderInBrowser(<Omnibar location={location} />);
    await userEvent.fill(page.getByRole("combobox"), "example.net/a");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(/example\.net\/a/);
  });

  // A page of the app's own by name is no row: the field lists the web's.
  it.each(places)("search the web from %s", async (_, location) => {
    await renderInBrowser(<Omnibar location={location} />);
    await userEvent.fill(page.getByRole("combobox"), "settings");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(/^Search the web for “settings”↩$/);
    await expect
      .element(page.getByRole("option", { name: "Settings", exact: true }))
      .not.toBeInTheDocument();
  });
});

describe("the field with the caret brought by the keyboard", () => {
  const chat = { kind: "chat", title: "Trip to Lisbon" } as const;

  it("keeps the place on show for a caret the keyboard brought, until a letter is typed", async () => {
    await renderInBrowser(
      <Omnibar location={chat} resting={<span>Trip to Lisbon</span>} />,
    );
    const field = page.getByRole("combobox");
    field.element().focus();

    await expect.element(page.getByText("Trip to Lisbon")).toBeVisible();
    await userEvent.keyboard("l");
    await expect
      .element(page.getByText("Trip to Lisbon"))
      .not.toBeInTheDocument();
    await expect.element(field).toHaveValue("l");
  });
});

// Earlier searches come back from their results pages in history, under the
// words typed, rather than as the pages themselves.
describe("words searched before", () => {
  it("are offered as those searches, newest first, each once, with when", async () => {
    answers.set("history.live.recent", [
      {
        at: Date.now() - 2 * 24 * 60 * 60 * 1000,
        title: "rust lifetimes - Google Search",
        url: "https://www.google.com/search?q=rust+lifetimes",
      },
      {
        title: "Rust Lifetimes at DuckDuckGo",
        url: "https://duckduckgo.com/?q=Rust+Lifetimes&ia=web",
      },
      {
        title: "learn rust - Google Search",
        url: "https://www.google.com/search?q=learn+rust",
      },
    ]);
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);

    await userEvent.fill(page.getByRole("combobox"), "rust");

    await expect
      .element(page.getByRole("option", { name: /^rust lifetimes/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "learn rust" }))
      .toBeVisible();
    expect(rowsShown()).toMatchInlineSnapshot(`
      [
        "Search the web for “rust”↩",
        "rust lifetimes2 days ago",
        "learn rust",
      ]
    `);
  });
});

// A site the engine names lists under the search, which Return keeps, and is
// never written into the field.
describe("a site the engine names", () => {
  it("lists second, with its title and address", async () => {
    answers.set("browser.searchSuggestions", {
      searches: ["github", "github login", "github desktop", "github copilot"],
      sites: [
        {
          title: "How people build software · GitHub",
          url: "https://github.com/",
        },
      ],
    });
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    const field = page.getByRole("combobox");

    await userEvent.fill(field, "githu");

    await expect
      .element(page.getByRole("option", { name: /GitHub/ }))
      .toBeVisible();
    expect(rowsShown()).toMatchInlineSnapshot(`
      [
        "Search the web for “githu”↩",
        "How people build software · GitHubgithub.com",
        "github",
        "github login",
        "github desktop",
      ]
    `);
    await expect.element(field).toHaveValue("githu");
  });

  // The directory's own entry stands for the site, so the engine's row for
  // the same site is left out.
  it("lists the app directory's site in its place", async () => {
    answers.set("apps.live.catalogMarks", [
      {
        domain: "hubspot.com",
        name: "HubSpot",
        rank: 6,
        slug: "hubspot",
        tier: "featured",
      },
    ]);
    answers.set("browser.searchSuggestions", {
      searches: ["hubspot", "hubspot login"],
      sites: [{ title: "HubSpot", url: "https://www.hubspot.com/" }],
    });
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    const field = page.getByRole("combobox");

    await userEvent.fill(field, "hubs");

    await expect
      .element(page.getByRole("option", { name: /hubspot\.com/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "hubspot login" }))
      .toBeVisible();
    expect(rowsShown()).toMatchInlineSnapshot(`
      [
        "Search the web for “hubs”↩",
        "Hhubspot.comHubSpot",
        "hubspot",
        "hubspot login",
      ]
    `);
    await expect.element(field).toHaveValue("hubs");
  });
});

// A page open in another tab is listed as itself: Return or a click on its
// row loads it in the field's own tab, and its Switch to tab button, pressed
// or reached with Tab, goes to that tab. The command key with Return opens
// it in a new tab and Shift-Return in a new window, which the lit row says
// while the key is held.
describe("a page open in another tab", () => {
  const URL = "https://www.intercom.com/pricing";

  function WithTabs() {
    const seed = useSetAtom(seedWindowTabsAtom);
    useEffect(() => {
      seed({
        activeByGroup: { other: "intercom" },
        groups: { other: { name: "Competitors" } },
        tabs: [
          {
            group: "other",
            id: "intercom",
            kind: "page",
            openedAt: 1,
            url: URL,
          },
        ],
      });
    }, [seed]);
    return <Omnibar location={{ kind: "page", url: "https://zendesk.com/" }} />;
  }

  async function typeToRow() {
    answers.set("history.live.recent", [
      {
        at: Date.now() - 60 * 60 * 1000,
        title: "Pricing · Intercom",
        url: URL,
      },
    ]);
    await renderInBrowser(<WithTabs />);
    const field = page.getByRole("combobox");
    await userEvent.fill(field, "pricing interc");
    const row = page.getByRole("option", { name: /Pricing · Intercom/ });
    await expect.element(row).toMatchTextContent(/Switch to tab$/);
    return { field, row };
  }

  it("loads it here on Return, and goes to its tab from Switch to tab", async () => {
    const { field } = await typeToRow();
    expect(rowsShown()).toMatchInlineSnapshot(`
      [
        "Search the web for “pricing interc”↩",
        "Pricing · IntercomSwitch to tab",
      ]
    `);

    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(openedPages.mock.calls).toEqual([[URL]]);
    expect(shownTabs).not.toHaveBeenCalled();

    await userEvent.fill(field, "pricing interc");
    await userEvent.keyboard("{ArrowDown}{Tab}");
    await expect
      .element(page.getByRole("button", { name: "Switch to tab" }))
      .toHaveAttribute("data-keyed", "true");
    await userEvent.keyboard("{Enter}");
    expect(shownTabs).toHaveBeenCalledWith("intercom");

    shownTabs.mockClear();
    await userEvent.fill(field, "pricing interc");
    await userEvent.click(page.getByRole("button", { name: "Switch to tab" }));
    expect(shownTabs).toHaveBeenCalledWith("intercom");
  });

  it("opens it in a new tab on ⌘Return and a new window on Shift-Return, saying so while the key is held", async () => {
    const { field, row } = await typeToRow();
    await userEvent.keyboard("{ArrowDown}{Meta>}");
    await expect.element(row).toMatchTextContent(/Open in New Tab↩$/);
    await userEvent.keyboard("{Enter}{/Meta}");
    expect(openedPages).toHaveBeenLastCalledWith(URL, {
      from: { kind: "pick" },
      gesture: "newTab",
    });

    await userEvent.fill(field, "pricing interc");
    await userEvent.keyboard("{ArrowDown}{Shift>}");
    await expect.element(row).toMatchTextContent(/Open in New Window↩$/);
    await userEvent.keyboard("{Enter}{/Shift}");
    expect(openedPages).toHaveBeenLastCalledWith(URL, { gesture: "window" });

    // Shift-Return on its Switch to tab button is a new window too.
    await userEvent.fill(field, "pricing interc");
    await userEvent.keyboard("{ArrowDown}{Tab}{Shift>}{Enter}{/Shift}");
    expect(openedPages).toHaveBeenLastCalledWith(URL, { gesture: "window" });
    expect(shownTabs).not.toHaveBeenCalled();
  });
});

// A page visited can be taken off history from its row, which goes at once;
// a bookmark's row has no X.
describe("a page in history", () => {
  it("goes on Shift-Delete or its X, and a bookmark stays", async () => {
    answers.set("history.live.recent", [
      {
        at: Date.now() - 60 * 60 * 1000,
        title: "Suite plans · Zendesk",
        url: "https://www.zendesk.com/pricing",
      },
      {
        at: Date.now() - 2 * 60 * 60 * 1000,
        title: "Zendesk help center",
        url: "https://support.zendesk.com/hc",
      },
      {
        at: Date.now() - 3 * 60 * 60 * 1000,
        title: "Weather Radar",
        url: "https://radar.example.com/",
      },
    ]);
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    const field = page.getByRole("combobox");
    const remove = page.getByRole("button", { name: "Remove from History" });
    const help = page.getByRole("option", { name: /Zendesk help center/ });
    const plans = page.getByRole("option", { name: /Suite plans/ });

    // The X shows on the row the arrows are on, which Shift-Delete takes off.
    // The pointer waits on the field, off the rows, whose X it would show.
    await userEvent.hover(field);
    await userEvent.fill(field, "zendesk");
    await expect.element(help).toBeVisible();
    await expect.element(remove).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(help).toHaveAttribute("aria-selected", "true");
    expect(remove.elements()).toHaveLength(1);

    const removed = () =>
      calls.mock.calls
        .filter(([path]) => path === "history.remove")
        .map(([, input]) => input);
    await userEvent.keyboard("{Shift>}{Delete}{/Shift}");
    await expect.element(help).not.toBeInTheDocument();
    await expect.element(field).toHaveValue("https://www.zendesk.com/pricing");
    expect(removed()).toEqual([{ url: "https://support.zendesk.com/hc" }]);

    // The arrows land on the row above, whose X takes it off too.
    await expect.element(plans).toHaveAttribute("aria-selected", "true");
    await remove.click();
    await expect.element(plans).not.toBeInTheDocument();
    expect(removed()).toHaveLength(2);

    await userEvent.fill(field, "weather");
    await expect
      .element(page.getByRole("option", { name: /Weather Radar/ }))
      .toBeVisible();
    await expect.element(remove).not.toBeInTheDocument();
  });
});

// The field lists the web's rows, as a browser's does, in a list of eight;
// chats by title are the command menu's.
describe("the web's rows", () => {
  // The shell, as far as the field reads it.
  const shell = {
    chatTitles: new Map([
      ["c1", "Weather station wiring"],
      ["c2", "Weather app idea"],
      ["c3", "Weather for the trip"],
    ]),
    projects: [],
  } as unknown as WindowShell;
  const seedHistory = () => {
    answers.set("history.live.recent", [
      {
        at: Date.now() - 60 * 60 * 1000,
        title: "10-day forecast · Weather Underground",
        url: "https://www.wunderground.com/forecast",
      },
      {
        at: Date.now() - 2 * 60 * 60 * 1000,
        title: "weather tomorrow - Google Search",
        url: "https://www.google.com/search?q=weather+tomorrow",
      },
    ]);
  };
  it("lists bookmarks, pages and searches, and no chats", async () => {
    seedHistory();
    // A chat picked here by an earlier build matches no row.
    answers.set("history.fieldPicks", [
      { at: Date.now() - 60 * 60 * 1000, picked: "place:c2", typed: "weath" },
    ]);
    await renderInBrowser(
      <ShellContext value={shell}>
        <Omnibar location={{ kind: "newTab" }} />
      </ShellContext>,
    );

    await userEvent.fill(page.getByRole("combobox"), "weather");

    await expect
      .element(page.getByRole("option", { name: /weather tomorrow/ }))
      .toBeVisible();
    expect(rowsShown()).toMatchInlineSnapshot(`
      [
        "Search the web for “weather”↩",
        "Weather Radarradar.example.com",
        "10-day forecast · Weather Undergroundwunderground.com/forecast1 hour ago",
        "weather tomorrow2 hours ago",
      ]
    `);
  });

  it("lists what was picked for the letters before past its kind's own limit", async () => {
    seedHistory();
    answers.set("browser.searchSuggestions", {
      searches: [
        "weather today",
        "weather radar",
        "weather map",
        "weather alerts",
      ],
      sites: [],
    });
    answers.set("history.fieldPicks", [
      {
        at: Date.now() - 60 * 60 * 1000,
        picked: "suggestion:weather alerts",
        typed: "weather",
      },
    ]);
    await renderInBrowser(
      <ShellContext value={shell}>
        <Omnibar location={{ kind: "newTab" }} />
      </ShellContext>,
    );

    await userEvent.fill(page.getByRole("combobox"), "weather");

    await expect
      .element(page.getByRole("option", { name: "weather alerts" }))
      .toBeVisible();
    expect(rowsShown().slice(0, 2)).toMatchInlineSnapshot(`
      [
        "Search the web for “weather”↩",
        "weather alerts",
      ]
    `);
  });

  it("lists what was picked for the letters before second, which Return leaves", async () => {
    seedHistory();
    answers.set("browser.searchSuggestions", {
      searches: ["weather today", "weather radar", "weather map"],
      sites: [],
    });
    answers.set("history.fieldPicks", [
      {
        at: Date.now() - 60 * 60 * 1000,
        picked: "suggestion:weather map",
        typed: "weath",
      },
    ]);
    await renderInBrowser(
      <ShellContext value={shell}>
        <Omnibar location={{ kind: "newTab" }} />
      </ShellContext>,
    );
    const field = page.getByRole("combobox");

    await userEvent.fill(field, "weather");

    await expect
      .element(page.getByRole("option", { name: "weather map" }))
      .toBeVisible();
    expect(rowsShown()).toMatchInlineSnapshot(`
      [
        "Search the web for “weather”↩",
        "weather map",
        "Weather Radarradar.example.com",
        "10-day forecast · Weather Undergroundwunderground.com/forecast1 hour ago",
        "weather tomorrow2 hours ago",
        "weather today",
        "weather radar",
      ]
    `);
    await expect
      .element(page.getByRole("option").first())
      .toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
    expect(
      calls.mock.calls.filter(([path]) => path === "history.noteFieldPicked"),
    ).toEqual([
      [
        "history.noteFieldPicked",
        {
          picked: "page:https://www.wunderground.com/forecast",
          typed: "weather",
        },
      ],
    ]);
  });
});

// Chrome's rich autocompletion: a page picked here before for words these
// start has the rest of its title written in, its address muted after it.
describe("a page picked before for longer words", () => {
  const DOCS = "https://docs.google.com/document/u/0/";
  it("has its title written in ahead of the caret, and opens on Return", async () => {
    answers.set("history.live.recent", [
      { at: Date.now() - 60 * 60 * 1000, title: "Google Docs", url: DOCS },
    ]);
    answers.set("history.fieldPicks", [
      {
        at: Date.now() - 60 * 60 * 1000,
        picked: `page:${DOCS}`,
        typed: "goog",
      },
    ]);
    await renderInBrowser(
      <div className="relative flex h-7 w-96 items-center">
        <Omnibar location={{ kind: "newTab" }} />
      </div>,
    );
    const field = page.getByRole("combobox");

    await userEvent.type(field, "goo");

    await expect.element(field).toHaveValue("google Docs");
    const box = field.element() as HTMLInputElement;
    expect([box.selectionStart, box.selectionEnd]).toEqual([3, 11]);
    const address = shownAddressAfter(box);
    expect(address?.textContent).toBe("docs.google.com/document/u/0");
    expect(address?.hidden).toBe(false);
    // Starting where the title ends, its own padding the gap.
    expect(
      Math.abs(
        (address?.getBoundingClientRect().left ?? 0) -
          (box.getBoundingClientRect().left + measureText(box, "google Docs")),
      ),
    ).toBeLessThan(1);

    // The caret moved to the end keeps the title, and Return its page.
    await userEvent.keyboard("{End}");
    await expect.element(field).toHaveValue("google Docs");
    await userEvent.keyboard("{Enter}");
    expect(openedPages.mock.calls).toEqual([[DOCS]]);
  });

  it("is not written in once a letter is taken away", async () => {
    answers.set("history.live.recent", [
      { at: Date.now() - 60 * 60 * 1000, title: "Google Docs", url: DOCS },
    ]);
    answers.set("history.fieldPicks", [
      {
        at: Date.now() - 60 * 60 * 1000,
        picked: `page:${DOCS}`,
        typed: "goog",
      },
    ]);
    await renderInBrowser(<Omnibar location={{ kind: "newTab" }} />);
    const field = page.getByRole("combobox");

    await userEvent.type(field, "goo");
    await expect.element(field).toHaveValue("google Docs");
    await userEvent.keyboard("{Backspace}");

    await expect.element(field).toHaveValue("goo");
    expect(shownAddressAfter(field.element())).toBeNull();
  });
});

/** The address the field shows muted after a title written in. */
function shownAddressAfter(box: Element) {
  return (
    box.parentElement?.querySelector<HTMLElement>(
      ":scope > span[aria-hidden]",
    ) ?? null
  );
}

/** How wide the words are in the field's own type. */
function measureText(box: Element, words: string) {
  const context = document.createElement("canvas").getContext("2d");
  const style = getComputedStyle(box);
  if (!context) {
    return 0;
  }
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return context.measureText(words).width;
}
