import {
  clipboard,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { EventEmitter } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  attachGuestInteractions,
  menuDownloadRequest,
  setExtensionMenuItems,
} from "./guest-interactions";
import { guests } from "./guest-registry";

// A menu reads as the items it was built from and those appended after.
const { buildFromTemplate, MenuItem } = vi.hoisted(() => ({
  buildFromTemplate: vi.fn((template: MenuItemConstructorOptions[]) => {
    const items = [...template];
    return {
      append: (item: MenuItemConstructorOptions) => {
        items.push(item);
      },
      items,
      popup: vi.fn(),
    };
  }),
  MenuItem: class {
    constructor(options: MenuItemConstructorOptions) {
      Object.assign(this, options);
    }
  },
}));

const { WINDOW } = vi.hoisted(() => ({ WINDOW: { id: "window" } }));
const windowPage = { isDestroyed: () => false };
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => WINDOW },
  clipboard: { writeText: vi.fn() },
  Menu: { buildFromTemplate },
  MenuItem,
  webContents: { fromId: () => windowPage },
}));

vi.mock("@/electron-main/lib/open-external", () => ({
  openExternal: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => "duckduckgo" }),
  isDeveloperMode: () => false,
}));
const { savePageWithDialog } = vi.hoisted(() => ({
  savePageWithDialog: vi.fn(),
}));
vi.mock("./save-page", () => ({ savePageWithDialog }));

const PLATFORM = process.platform;
function setPlatform(value: NodeJS.Platform) {
  Object.defineProperty(process, "platform", { configurable: true, value });
}
// Look Up is the Mac's alone; every other row reads the same everywhere.
beforeEach(() => {
  setPlatform("linux");
});
afterEach(() => {
  setPlatform(PLATFORM);
});
const { downloadFromPage, saveAsFromPage, saveVideoFrameFromPage } = vi.hoisted(
  () => ({
    downloadFromPage: vi.fn(),
    saveAsFromPage: vi.fn(),
    saveVideoFrameFromPage: vi.fn(),
  }),
);
vi.mock("./downloads", () => ({
  downloadFromPage,
  saveAsFromPage,
  saveVideoFrameFromPage,
}));

const CAT = "https://example.com/cat.jpg";

// Electron's event payloads are far wider than the handful of fields the menu
// reads, so the doubles carry those fields and are shaped on the way in.
function buildMenu(
  linkURL: string,
  params: Record<string, unknown> = {},
  { hostWebContents = windowPage as null | object, inPopup = false } = {},
) {
  const handlers = new Map<string, (event: unknown, params: unknown) => void>();
  const loadURL = vi.fn(() => Promise.resolve());
  const bookmark = vi.fn();
  const comment = vi.fn();
  const openApp = vi.fn();
  const openIn = vi.fn();
  const step = vi.fn();
  const goBack = vi.fn();
  const copyImageAt = vi.fn();
  const copyVideoFrameAt = vi.fn();
  const replaceMisspelling = vi.fn();
  const addWordToSpellCheckerDictionary = vi.fn();
  const print = vi.fn();
  const showDefinitionForSelection = vi.fn();
  const guest = {
    copyImageAt,
    copyVideoFrameAt,
    getZoomFactor: () => 2,
    hostWebContents,
    id: 9,
    executeJavaScript: vi.fn(() => Promise.resolve()),
    loadURL,
    navigationHistory: {
      canGoBack: () => true,
      canGoForward: () => false,
      goBack,
    },
    on: (event: string, handler: (event: unknown, params: unknown) => void) => {
      handlers.set(event, handler);
    },
    print,
    reload: vi.fn(),
    replaceMisspelling,
    session: { addWordToSpellCheckerDictionary },
    showDefinitionForSelection,
  } as unknown as WebContents;

  attachGuestInteractions(
    guest,
    inPopup
      ? { mayOpen: () => true, step }
      : { bookmark, comment, mayOpen: () => true, openApp, openIn, step },
  );
  handlers.get("context-menu")?.(null, {
    dictionarySuggestions: [],
    editFlags: { canCopy: true, canCut: false, canPaste: false },
    frame: null,
    hasImageContents: false,
    isEditable: false,
    linkText: "",
    linkURL,
    mediaFlags: { canSave: true },
    referrerPolicy: { policy: "strict-origin-when-cross-origin", url: "" },
    suggestedFilename: "",
    mediaType: "none",
    pageURL: "https://example.com/post",
    misspelledWord: "",
    selectionText: "",
    srcURL: "",
    x: 10,
    y: 20,
    ...params,
  });

  const items: MenuItemConstructorOptions[] =
    buildFromTemplate.mock.results.at(-1)?.value.items ?? [];
  const find = (label: string) => items.find((item) => item.label === label);
  // The handlers ignore every argument Electron passes them.
  const click = (label: string) => {
    (find(label)?.click as (() => void) | undefined)?.();
  };
  return {
    addWordToSpellCheckerDictionary,
    back: find("Back"),
    click,
    comment,
    copyImageAt,
    copyVideoFrameAt,
    find,
    goBack,
    labels: items.flatMap((item) => (item.label ? [item.label] : [])),
    // The menu as it reads, a separator drawn as a rule.
    lines: items.map((item) =>
      item.type === "separator"
        ? "---"
        : `${item.label ?? ""}${item.enabled === false ? " (disabled)" : ""}`,
    ),
    loadURL,
    print,
    replaceMisspelling,
    bookmark,
    showDefinitionForSelection,
    openApp,
    openIn,
    openLink: items.find((item) => item.label === "Open Link"),
    openLinkInNewTab: items.find(
      (item) => item.label === "Open Link in New Tab",
    ),
    step,
  };
}

describe("the guest context menu", () => {
  it("offers Comment… on a local page only, and passes on where it was pressed", () => {
    expect(buildMenu("").labels).not.toContain("Comment…");

    const { click, comment } = buildMenu("", {
      pageURL: "file:///tmp/a.html",
      selectionText: "menu",
    });
    click("Comment…");

    expect(comment).toHaveBeenCalledWith({
      selectionText: "menu",
      x: 10,
      y: 20,
    });
  });

  it("offers Open Link for an http(s) link, above Copy Link", () => {
    const { labels } = buildMenu(
      "https://www.amazon.com/gp/product/B0B8F29SP8",
    );

    expect(labels).toContain("Open Link");
    expect(labels.indexOf("Open Link")).toBeLessThan(
      labels.indexOf("Copy Link"),
    );
  });

  it("navigates the guest itself, since it holds one page", () => {
    const { loadURL, openLink } = buildMenu(
      "https://www.amazon.com/gp/product/B0B8F29SP8",
    );

    // The handler ignores every argument Electron passes it.
    (openLink?.click as (() => void) | undefined)?.();

    expect(loadURL).toHaveBeenCalledWith(
      "https://www.amazon.com/gp/product/B0B8F29SP8",
    );
  });

  it("opens an app link to a file as the file, in a tab or here", () => {
    const page = path.resolve("/Users/mac-user/wireframes/a.html");
    const address = pathToFileURL(page).href;
    const { click, labels, loadURL, openIn } = buildMenu(
      `instrument://file/${page.replaceAll(path.sep, "/")}`,
    );

    expect(labels).toEqual(
      expect.arrayContaining([
        "Open Link",
        "Open Link in New Tab",
        "Open Link in New Window",
        "Copy Link",
      ]),
    );
    click("Open Link in New Tab");
    click("Open Link");
    expect(openIn).toHaveBeenCalledWith(address, "tab");
    expect(loadURL).toHaveBeenCalledWith(address);
  });

  // A website could steer the app through its links, so only a page on
  // this computer opens one.
  it.each([
    ["a website", "https://example.com/", ["Copy Link"]],
    [
      "a file's page",
      "file:///Users/mac-user/site/index.html",
      [
        "Open Link",
        "Open Link in New Tab",
        "Open Link in New Window",
        "Open Link in Split",
        "Open Link in New Tab Group",
        "Add Link to Bookmarks…",
        "Copy Link",
        "Comment…",
      ],
    ],
  ])("opens a link into the app from %s as listed", (_name, pageURL, rows) => {
    const { click, labels, openApp } = buildMenu(
      "instrument://screen/shortcuts",
      { pageURL },
    );

    expect(labels).toEqual(rows);
    click("Open Link");
    click("Open Link in Split");
    expect(openApp.mock.calls).toEqual(
      rows.includes("Open Link")
        ? [
            ["instrument://screen/shortcuts", "here"],
            ["instrument://screen/shortcuts", "split"],
          ]
        : [],
    );
  });

  it("downloads a linked file through the page", () => {
    const { click } = buildMenu("https://example.com/report.pdf", {
      suggestedFilename: "March report.pdf",
    });

    click("Download Linked File");
    click("Download Linked File As…");

    // The page as Referer and the link's own name, as Chrome's Save Link As sends them.
    const request = {
      headers: { Referer: "https://example.com/post" },
      suggestedFilename: "March report.pdf",
    };
    expect(downloadFromPage).toHaveBeenCalledWith(
      expect.anything(),
      "https://example.com/report.pdf",
      request,
    );
    expect(saveAsFromPage).toHaveBeenCalledWith(
      expect.anything(),
      "https://example.com/report.pdf",
      request,
    );
  });

  it("offers the link in a tab of the window's own", () => {
    const { openIn, openLinkInNewTab } = buildMenu(
      "file:///Users/me/site/b.html",
    );

    (openLinkInNewTab?.click as (() => void) | undefined)?.();

    expect(openIn).toHaveBeenCalledWith("file:///Users/me/site/b.html", "tab");
  });

  it.each([
    ["Open Link in Split", "split"],
    ["Open Link in New Tab Group", "group"],
    ["Open Link in New Window", "window"],
  ])("opens the link from %s in the place it names", (label, place) => {
    const { click, openIn } = buildMenu("https://example.com/next");

    click(label);

    expect(openIn).toHaveBeenCalledWith("https://example.com/next", place);
  });

  it("keeps the link as a bookmark under its text", () => {
    const { bookmark, click } = buildMenu("https://example.com/next", {
      linkText: "  Next page ",
    });

    click("Add Link to Bookmarks…");

    expect(bookmark).toHaveBeenCalledWith(
      "https://example.com/next",
      "Next page",
    );
  });

  // Back from a page's first entry is its tab's back (to the screen it was
  // opened from), which only the window knows; the menu asks the window.
  it("asks the window to step back rather than stepping the guest", () => {
    const { back, goBack, step } = buildMenu("");

    (back?.click as (() => void) | undefined)?.();

    expect(step).toHaveBeenCalledWith("back");
    expect(goBack).not.toHaveBeenCalled();
  });

  it("omits Open Link for a link the guest cannot navigate to", () => {
    const { labels } = buildMenu("mailto:someone@example.com");

    expect(labels).not.toContain("Open Link");
    expect(labels).toEqual(["Copy Email Address"]);
  });

  it("reads as a browser's over plain text", () => {
    expect(buildMenu("", { selectionText: "a cat" }).lines)
      .toMatchInlineSnapshot(`
        [
          "Cut (disabled)",
          "Copy",
          "Copy Link to Highlight",
          "Search DuckDuckGo for “a cat”",
          "Paste (disabled)",
          "---",
          "Select All",
        ]
      `);
  });

  it("reads as Chrome's over the page itself", () => {
    expect(buildMenu("").lines).toMatchInlineSnapshot(`
      [
        "Back",
        "Forward (disabled)",
        "Reload",
        "---",
        "Save As…",
        "Print…",
        "---",
        "View Page Source",
      ]
    `);
  });

  it("follows the page's own items with what extensions add", () => {
    setExtensionMenuItems(() => [
      // A label is all the menu double reads of an item.
      { label: "1Password" } as unknown as Electron.MenuItem,
    ]);
    const { lines } = buildMenu("");
    setExtensionMenuItems(() => []);
    expect(lines.slice(-3)).toEqual(["View Page Source", "---", "1Password"]);
  });

  it("saves a popup's page over the window its tab is in", () => {
    const { click } = buildMenu("", {}, { hostWebContents: null });
    guests.track(
      // The fields a record reads.
      Object.assign(new EventEmitter(), { id: 9 }) as unknown as WebContents,
      "popup",
    ).entry = { hostId: 7 } as never;

    click("Save As…");

    expect(savePageWithDialog).toHaveBeenLastCalledWith(
      expect.anything(),
      WINDOW,
    );
  });

  it("saves, prints and opens the page's source in a tab", () => {
    const { click, openIn, print } = buildMenu("");

    click("Save As…");
    click("Print…");
    click("View Page Source");

    expect(savePageWithDialog).toHaveBeenCalledWith(expect.anything(), WINDOW);
    expect(print).toHaveBeenCalled();
    expect(openIn).toHaveBeenCalledWith(
      "view-source:https://example.com/post",
      "tab",
    );
  });

  it("offers no source of a file's page", () => {
    expect(
      buildMenu("", { pageURL: "file:///tmp/a.html" }).labels,
    ).not.toContain("View Page Source");
  });

  it("keeps a popup window's menu to the page's own steps", () => {
    expect(buildMenu("", {}, { inPopup: true }).lines).toMatchInlineSnapshot(`
      [
        "Back",
        "Forward (disabled)",
        "Reload",
      ]
    `);
  });

  it("searches the chosen engine for the selection in a tab", () => {
    const { click, labels, openIn } = buildMenu("", {
      selectionText: "  the   cat\nsat ",
    });

    expect(labels).toContain("Search DuckDuckGo for “the cat sat”");
    click("Search DuckDuckGo for “the cat sat”");
    expect(openIn).toHaveBeenCalledWith(
      "https://duckduckgo.com/?q=the%20%20%20cat%0Asat",
      "tab",
    );
  });

  it("cuts a long selection short in the rows that quote it", () => {
    setPlatform("darwin");
    const { lines } = buildMenu("", { selectionText: "word ".repeat(20) });

    expect(lines.slice(0, 2)).toMatchInlineSnapshot(`
      [
        "Look Up “word word word word word word word word word word…”",
        "---",
      ]
    `);
  });

  it("looks up the selection on a Mac", () => {
    setPlatform("darwin");
    const { click, showDefinitionForSelection } = buildMenu("", {
      selectionText: "cat",
    });

    click("Look Up “cat”");
    expect(showDefinitionForSelection).toHaveBeenCalled();
  });

  it("reads as a browser's in a field", () => {
    expect(
      buildMenu("", {
        editFlags: {
          canCopy: true,
          canCut: true,
          canPaste: true,
          canRedo: false,
          canUndo: true,
        },
        isEditable: true,
        selectionText: "cat",
      }).lines,
    ).toMatchInlineSnapshot(`
      [
        "Undo",
        "Redo (disabled)",
        "---",
        "Cut",
        "Copy",
        "Search DuckDuckGo for “cat”",
        "Paste",
        "Paste and Match Style",
        "---",
        "Select All",
      ]
    `);
  });

  it("copies a link to the text selected on a web page", () => {
    const { click, lines } = buildMenu("", {
      frameURL: "https://example.com/post",
      pageURL: "https://example.com/post",
      selectionText: "a cat",
    });

    expect(lines).toContain("Copy Link to Highlight");
    click("Copy Link to Highlight");
    expect(clipboard.writeText).toHaveBeenLastCalledWith(
      "https://example.com/post#:~:text=a%20cat",
    );
  });

  it.each([
    ["in a field", { isEditable: true }],
    ["in a frame", { frameURL: "https://ads.example/frame" }],
    ["on a file", { frameURL: "", pageURL: "file:///tmp/a.html" }],
  ])("offers no link to a highlight %s", (_where, params) => {
    expect(
      buildMenu("", {
        pageURL: "https://example.com/post",
        selectionText: "a cat",
        ...params,
      }).labels,
    ).not.toContain("Copy Link to Highlight");
  });

  it("offers an image's own items over an image", () => {
    expect(
      buildMenu("", { hasImageContents: true, mediaType: "image", srcURL: CAT })
        .lines,
    ).toMatchInlineSnapshot(`
      [
        "Open Image in New Tab",
        "Save Image As…",
        "Copy Image",
        "Copy Image Address",
        "---",
      ]
    `);
  });

  it("puts the link's items above the image's over a linked image", () => {
    expect(
      buildMenu("https://example.com/cats", {
        hasImageContents: true,
        mediaType: "image",
        srcURL: CAT,
      }).lines,
    ).toMatchInlineSnapshot(`
      [
        "Open Link",
        "Open Link in New Tab",
        "Open Link in New Window",
        "Open Link in Split",
        "Open Link in New Tab Group",
        "---",
        "Download Linked File",
        "Download Linked File As…",
        "---",
        "Add Link to Bookmarks…",
        "Copy Link",
        "---",
        "Open Image in New Tab",
        "Save Image As…",
        "Copy Image",
        "Copy Image Address",
        "---",
      ]
    `);
  });

  it("puts a misspelled word's suggestions at the top in a field", () => {
    expect(
      buildMenu("", {
        dictionarySuggestions: ["cat", "cast"],
        editFlags: { canCopy: true, canCut: true, canPaste: true },
        isEditable: true,
        misspelledWord: "caat",
        selectionText: "caat",
      }).lines,
    ).toMatchInlineSnapshot(`
      [
        "cat",
        "cast",
        "---",
        "Add to Dictionary",
        "---",
        "Undo",
        "Redo",
        "---",
        "Cut",
        "Copy",
        "Paste",
        "Paste and Match Style",
        "---",
        "Select All",
      ]
    `);
  });

  it("says no guesses were found for a word with none", () => {
    const { find } = buildMenu("", {
      isEditable: true,
      misspelledWord: "qzxv",
      selectionText: "qzxv",
    });

    expect(find("No Guesses Found")?.enabled).toBe(false);
  });

  it("replaces the word, or adds it to the dictionary", () => {
    const { addWordToSpellCheckerDictionary, click, replaceMisspelling } =
      buildMenu("", {
        dictionarySuggestions: ["cat"],
        isEditable: true,
        misspelledWord: "caat",
        selectionText: "caat",
      });

    click("cat");
    click("Add to Dictionary");

    expect(replaceMisspelling).toHaveBeenCalledWith("cat");
    expect(addWordToSpellCheckerDictionary).toHaveBeenCalledWith("caat");
  });

  it("copies, saves and opens the image under the pointer", () => {
    const { click, copyImageAt, openIn } = buildMenu("", {
      hasImageContents: true,
      mediaType: "image",
      srcURL: CAT,
    });

    click("Copy Image");
    click("Save Image As…");
    click("Open Image in New Tab");

    expect(copyImageAt).toHaveBeenCalledWith(10, 20);
    expect(saveAsFromPage).toHaveBeenCalledWith(expect.anything(), CAT, {
      headers: expect.objectContaining({
        Accept: expect.stringMatching(/^image\//),
      }),
      suggestedFilename: "",
    });
    expect(openIn).toHaveBeenCalledWith(CAT, "tab");
  });

  it("disables Copy Image for an image that has not loaded", () => {
    const { find } = buildMenu("", { mediaType: "image", srcURL: CAT });

    expect(find("Copy Image")?.enabled).toBe(false);
  });

  it("offers a video's address and a save, with no copy of its picture", () => {
    const { labels } = buildMenu("", {
      mediaType: "video",
      srcURL: "https://example.com/cat.mp4",
    });

    expect(labels).toEqual(
      expect.arrayContaining([
        "Open Video in New Tab",
        "Save Video As…",
        "Copy Video Address",
      ]),
    );
    expect(labels).not.toContain("Copy Image");
  });

  it("offers a video's frame as Chrome does, around the video's own rows", () => {
    const { click, copyVideoFrameAt, lines } = buildMenu("", {
      mediaType: "video",
      srcURL: "https://example.com/cat.mp4",
    });

    expect(lines.slice(0, 5)).toEqual([
      "Open Video in New Tab",
      "Save Video Frame As…",
      "Save Video As…",
      "Copy Video Frame",
      "Copy Video Address",
    ]);
    click("Save Video Frame As…");
    click("Copy Video Frame");
    expect(saveVideoFrameFromPage).toHaveBeenCalledWith(
      expect.anything(),
      10,
      20,
    );
    expect(copyVideoFrameAt).toHaveBeenCalledWith(10, 20);
  });

  it("saves a canvas's pixels from the page's top frame, at the point in page pixels", async () => {
    const executeJavaScript = vi.fn(() =>
      Promise.resolve("data:image/png;base64,iVBOR"),
    );
    const { click, copyImageAt, lines } = buildMenu("", {
      frame: { executeJavaScript, parent: null },
      hasImageContents: true,
      mediaType: "canvas",
    });

    expect(lines.slice(0, 2)).toEqual(["Save Image As…", "Copy Image"]);
    click("Save Image As…");
    click("Copy Image");
    await vi.waitFor(() => {
      expect(saveAsFromPage).toHaveBeenCalledWith(
        expect.anything(),
        "data:image/png;base64,iVBOR",
      );
    });
    // The menu's point over the page zoomed to 200%.
    expect(executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining("elementFromPoint(5, 10)"),
    );
    expect(copyImageAt).toHaveBeenCalledWith(10, 20);
  });

  it("offers only Copy Image over a canvas in a frame inside the page", () => {
    const { lines } = buildMenu("", {
      frame: { executeJavaScript: vi.fn(), parent: {} },
      hasImageContents: true,
      mediaType: "canvas",
    });

    expect(lines.slice(0, 2)).toEqual(["Copy Image", "---"]);
  });

  it("disables Save Video As… for a stream the page feeds the player", () => {
    const { find } = buildMenu("", {
      mediaFlags: { canSave: false },
      mediaType: "video",
      srcURL: "blob:https://example.com/5f0c",
    });

    expect(find("Save Video As…")?.enabled).toBe(false);
  });
});

describe("menuDownloadRequest", () => {
  it.each([
    // Chromium's default: the origin alone across sites.
    {
      expected: "https://shop.example/",
      from: "https://shop.example/item/4?tab=photos#top",
      policy: "strict-origin-when-cross-origin" as const,
      to: "https://cdn.example/cat.jpg",
    },
    // The whole address, fragment dropped, within the site.
    {
      expected: "https://shop.example/item/4?tab=photos",
      from: "https://shop.example/item/4?tab=photos#top",
      policy: "default" as const,
      to: "https://shop.example/cat.jpg",
    },
    // Nothing from a secure page to a plain http address.
    {
      expected: undefined,
      from: "https://shop.example/item/4",
      policy: "no-referrer-when-downgrade" as const,
      to: "http://cdn.example/cat.jpg",
    },
    {
      expected: undefined,
      from: "https://shop.example/item/4",
      policy: "same-origin" as const,
      to: "https://cdn.example/cat.jpg",
    },
    {
      expected: "https://shop.example/item/4",
      from: "https://shop.example/item/4",
      policy: "unsafe-url" as const,
      to: "http://cdn.example/cat.jpg",
    },
    // A page that isn't on the web sends none.
    {
      expected: undefined,
      from: "file:///tmp/page.html",
      policy: "unsafe-url" as const,
      to: "https://cdn.example/cat.jpg",
    },
  ])(
    "sends $expected from $from to $to under $policy",
    ({ expected, from, policy, to }) => {
      const { headers } = menuDownloadRequest(
        {
          frameURL: from,
          pageURL: "https://elsewhere.example/",
          referrerPolicy: { policy, url: from },
          suggestedFilename: "",
        },
        to,
      );
      expect(headers.Referer).toBe(expected);
    },
  );
});

describe("thumb buttons", () => {
  // A press anywhere in the page, a frame from another site included, comes
  // through the page's one `before-mouse-event`.
  function press(button: string) {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const guest = {
      on: (event: string, handler: (...args: unknown[]) => void) => {
        handlers.set(event, handler);
      },
    } as unknown as WebContents;
    const step = vi.fn();
    attachGuestInteractions(guest, { mayOpen: () => true, step });
    const prevented = ["mouseDown", "mouseUp"].map((type) => {
      const preventDefault = vi.fn();
      handlers.get("before-mouse-event")?.(
        { preventDefault },
        { button, type },
      );
      return preventDefault.mock.calls.length > 0;
    });
    return { prevented, steps: step.mock.calls };
  }

  it.each(["back", "forward"])(
    "steps the tab %s on the release and keeps the press from the page",
    (button) => {
      setPlatform("darwin");
      expect(press(button)).toEqual({
        prevented: [true, true],
        steps: [[button]],
      });
    },
  );

  it("leaves the main buttons to the page", () => {
    setPlatform("darwin");
    expect(press("left")).toEqual({ prevented: [false, false], steps: [] });
  });

  it("leaves thumbs to the window's app-command off a Mac", () => {
    expect(press("back")).toEqual({ prevented: [false, false], steps: [] });
  });
});
