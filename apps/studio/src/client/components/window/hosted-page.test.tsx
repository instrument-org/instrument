import { type WindowTab } from "@/shared/window/window-tab";
import { fileHref } from "@/shared/computer-href";
import { StoreId } from "@instrument-org/workspace/client";
import { render, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  agentPageOfTab,
  keepsHostedPage,
  pageFileOfTab,
  strandedHostedPages,
  tabIdOfPage,
  undrawnHostedStep,
  useHostedPage,
} from "./hosted-page";

const GROUP = StoreId.SessionSchema.parse("ses_01JAAAAAAAAAAAAAAAAAAAAAAA");
const FILE_URL = "file:///Users/mac-user/site/index.html";
/** The page each file tab draws in its viewer, by the file tab's id. */
const PAGE_OF: Record<string, string> = { files: StoreId.newTabId() };

const guest_ = vi.hoisted(() => ({ url: "" }));

const main_ = vi.hoisted(() => ({
  movePage: vi.fn(() => Promise.resolve()),
}));

const browser_ = vi.hoisted(() => ({
  navigateTab: vi.fn<(id: string, url: string) => void>(),
  openOrFocus: vi.fn(),
}));

const window_ = vi.hoisted(() => ({
  close: vi.fn<(id: string) => void>(),
  tabs: [] as { group?: string; id: string; kind: string; url?: string }[],
}));

vi.mock("@/client/lib/browser-pool", () => ({
  getGuest: () => (guest_.url === "" ? null : { url: () => guest_.url }),
  goGuest: () => false,
  onPageThumb: () => () => undefined,
}));
vi.mock("@/client/rpc/main-client", () => ({
  mainClient: {
    browser: {
      keepHistory: { call: () => Promise.resolve() },
      movePage: { call: main_.movePage },
    },
  },
}));
vi.mock("./page-hosts", () => ({ usePageHost: () => undefined }));
vi.mock("./context", () => ({
  useWindow: () => ({ browser: browser_ }),
}));
vi.mock("./window-tabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./window-tabs")>()),
  useWindowTabs: () => ({ allTabs: window_.tabs, close: window_.close }),
}));

function screenTab(id: string, href: string, side?: 1): WindowTab {
  return { group: GROUP, href, id, kind: "screen", ...(side ? { side } : {}) };
}

function hostedPage(owner: string): WindowTab {
  return {
    drawnIn: { tab: owner },
    id: PAGE_OF[owner] ?? owner,
    kind: "page",
    openedAt: 0,
    url: FILE_URL,
  };
}

describe("useHostedPage", () => {
  beforeEach(() => {
    window_.close.mockClear();
    window_.tabs = [hostedPage("files")];
    guest_.url = "";
  });

  // A group draws only the tab up on each side, so switching tabs there
  // takes the file tab's viewer away; its page staying open is what keeps
  // it live, rather than loaded again when the tab comes back up.
  it.each([
    ["keeps the page when its tab is only put behind", true, []],
    ["closes the page when its tab goes", false, [PAGE_OF.files]],
  ])("%s", async (_case, keeps, closed) => {
    const { unmount } = renderHook(() =>
      useHostedPage({
        drawnIn: { tab: "files" },
        host: { chrome: false, isActive: true },
        keepsPage: () => keeps,
        url: FILE_URL,
      }),
    );
    unmount();
    await Promise.resolve();
    expect(window_.close.mock.calls.map(([id]) => id)).toEqual(closed);
  });

  // A file tab moved to the other side of its group, or its screen's router
  // made again, draws its viewer afresh: the old one goes and the new one
  // comes in one commit, and the page stays with the new one.
  it("keeps the page for a viewer drawn afresh in one commit", async () => {
    function Viewer() {
      useHostedPage({
        drawnIn: { tab: "files" },
        host: { chrome: false, isActive: true },
        keepsPage: () => false,
        url: FILE_URL,
      });
      return null;
    }
    const { rerender } = render(<Viewer key="before" />);
    rerender(<Viewer key="after" />);
    await Promise.resolve();
    expect(window_.close).not.toHaveBeenCalled();
  });

  // A link to a place in a page already up on its file sends the page there;
  // the same viewer drawn again leaves it wherever it has gone since.
  it("sends a page already on its file to each new place a link names, once", () => {
    browser_.navigateTab.mockClear();
    function Viewer({ url }: { url: string }) {
      useHostedPage({
        drawnIn: { tab: "files" },
        host: { chrome: false, isActive: true },
        keepsPage: () => true,
        url,
      });
      return null;
    }
    const { rerender } = render(<Viewer key="a" url={FILE_URL} />);
    rerender(<Viewer key="a" url={`${FILE_URL}?frame=2`} />);
    rerender(<Viewer key="b" url={`${FILE_URL}?frame=2`} />);
    rerender(<Viewer key="b" url={`${FILE_URL}?frame=3#notes`} />);
    expect(browser_.navigateTab.mock.calls).toEqual([
      [PAGE_OF.files, `${FILE_URL}?frame=2`],
      [PAGE_OF.files, `${FILE_URL}?frame=3#notes`],
    ]);
  });

  // A folder renamed takes the file's tab and its page to where the file is;
  // the page itself is main's to load, or to leave for what was typed in it.
  it("leaves a page at its place in a file whose folder is renamed", () => {
    const { rerender } = renderHook(
      ({ url }: { url: string }) =>
        useHostedPage({
          drawnIn: { tab: "files" },
          host: { chrome: false, isActive: true },
          url,
        }),
      { initialProps: { url: `${FILE_URL}?frame=4` } },
    );
    browser_.navigateTab.mockClear();
    const moved = `${FILE_URL.replace("/site/", "/garden/")}?frame=4`;
    window_.tabs = [{ ...hostedPage("files"), url: moved }];
    rerender({ url: moved });
    expect(browser_.navigateTab).not.toHaveBeenCalled();
  });

  // Main's word that the page is at the new address can come after the tab is.
  it("leaves a page up on a file another program renamed, and hands it to main", () => {
    guest_.url = `${FILE_URL}#notes`;
    const { rerender, result } = renderHook(
      ({ url }: { url: string }) =>
        useHostedPage({
          drawnIn: { tab: "files" },
          host: { chrome: false, isActive: true },
          url,
        }),
      { initialProps: { url: FILE_URL } },
    );
    browser_.navigateTab.mockClear();
    const from = "/Users/mac-user/site/index.html";
    const to = "/Users/mac-user/site/home.html";
    result.current.followFile({ from, to });
    rerender({ url: `file://${to}` });
    expect(browser_.navigateTab).not.toHaveBeenCalled();
    expect(main_.movePage.mock.calls).toEqual([
      [{ from, targetId: PAGE_OF.files, to }],
    ]);

    // Another file is still opened.
    const other = FILE_URL.replace("/site/", "/garden/");
    rerender({ url: other });
    expect(browser_.navigateTab.mock.calls).toEqual([[PAGE_OF.files, other]]);
  });
});

const PAGE_ID = PAGE_OF.files ?? "files";
const PAGE_FILE = fileHref("/Users/mac-user/site/index.html");
const pageOfFiles = hostedPage("files");
// The same page as a page tab of the group's own.
const { drawnIn: _drawnIn, ...pageOfNone } = pageOfFiles;
const groupPage: WindowTab = { ...pageOfNone, group: GROUP };

describe("a file tab's page", () => {
  it.each([
    ["on a page's file", PAGE_FILE, "/Users/mac-user/site/index.html"],
    [
      "on a page's source",
      fileHref("/Users/mac-user/site/index.html", { source: true }),
      undefined,
    ],
    ["on an image", fileHref("/Users/mac-user/site/cat.png"), undefined],
    ["on a folder", "/files?path=site&root=~", undefined],
    ["on another screen", "/apps", undefined],
  ])("reads the page's file of a tab %s", (_case, href, file) => {
    expect(pageFileOfTab(screenTab("files", href))).toBe(file);
  });

  it.each([
    ["on a page's file", [screenTab("files", PAGE_FILE)], true],
    ["closed", [], false],
    [
      "gone on to an image",
      [screenTab("files", fileHref("/Users/mac-user/site/cat.png"))],
      false,
    ],
  ])("keeps the page of a tab %s", (_case, tabs, expected) => {
    expect(keepsHostedPage([...tabs, pageOfFiles], "files")).toBe(expected);
  });

  it.each([
    [
      "its tab still on the file",
      [screenTab("files", PAGE_FILE)],
      ["files"],
      [],
    ],
    ["its tab closed", [], ["files"], [PAGE_ID]],
    [
      "its tab gone on to another screen",
      [screenTab("files", "/apps")],
      ["files"],
      [PAGE_ID],
    ],
    ["its tab not read yet", [], [], []],
  ])("closes a kept page with %s", (_case, tabs, seen, stranded) => {
    expect(strandedHostedPages([...tabs, pageOfFiles], new Set(seen))).toEqual(
      stranded,
    );
  });
});

describe("agentPageOfTab", () => {
  const files = screenTab("files", PAGE_FILE);

  it.each([
    ["a page tab by its own id", [], groupPage, { id: PAGE_ID }],
    ["a file tab by the page it draws", [pageOfFiles], files, { id: PAGE_ID }],
    [
      "a file tab with no page yet by where its page opens",
      [],
      files,
      { open: { drawnIn: { tab: "files" }, url: FILE_URL } },
    ],
    [
      "nothing for a file tab on an image",
      [],
      screenTab("files", fileHref("/Users/mac-user/site/cat.png")),
      undefined,
    ],
  ])("names %s", (_case, tabs, tab, page) => {
    expect(agentPageOfTab([...tabs, tab], tab)).toEqual(page);
  });
});

describe("tabIdOfPage", () => {
  // What a chat's card and the tab strip compare with the tabs on screen.
  it.each([
    ["a file tab's page as the file tab", pageOfFiles, "files"],
    ["a page tab as itself", groupPage, PAGE_ID],
    [
      "Quick Look's page as itself, no tab owning it",
      { ...pageOfNone, drawnIn: { surface: "quick-look" } },
      PAGE_ID,
    ],
  ])("names %s", (_case, page, tab) => {
    expect(tabIdOfPage(page)).toBe(tab);
  });
});

describe("undrawnHostedStep", () => {
  const files = screenTab("files", PAGE_FILE);
  const tabs = [files, pageOfFiles];

  // An agent drives the page of a file tab behind another; with no viewer
  // drawn to follow the page, the window moves the tab.
  it.each([
    [
      "a site makes the tab the page",
      "https://example.com/",
      false,
      { owner: "files", step: { kind: "site", url: "https://example.com/" } },
    ],
    [
      "another file walks the tab there",
      "file:///Users/mac-user/site/about.html",
      false,
      {
        owner: "files",
        step: { kind: "file", path: "/Users/mac-user/site/about.html" },
      },
    ],
    ["the file itself is no step", FILE_URL, false, undefined],
    [
      "a drawn viewer takes its own steps",
      "https://example.com/",
      true,
      undefined,
    ],
  ])("%s", (_case, url, drawn, step) => {
    expect(
      undrawnHostedStep(tabs, { isDrawn: () => drawn, pageId: PAGE_ID, url }),
    ).toEqual(step);
  });

  it("leaves a page of no file tab's alone", () => {
    const page = groupPage;
    expect(
      undrawnHostedStep([page], {
        isDrawn: () => false,
        pageId: PAGE_ID,
        url: "https://example.com/",
      }),
    ).toBeUndefined();
  });
});
