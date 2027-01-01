import { BROWSER_HREF, NEW_TAB_HREF, type WindowTab } from "./window-tab";
import { closeGroupTab, emptyTabsModel } from "@/shared/tabs-model";
import { fileHref } from "@/shared/computer-href";
import { drawnPageMember } from "@/shared/kept-state";
import { TabIdSchema, TabsModelSchema } from "@/shared/tabs";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  blankUpIn,
  addScreen,
  agentCloseKeeps,
  besideOf,
  closedSidesOf,
  closeSide,
  fileTabWalked,
  newTabHrefIn,
  pageBecomesFile,
  closeTab,
  dropGroup,
  focusSide,
  joinSides,
  groupLayoutOf,
  groupsOfOneTab,
  isBlankNewTab,
  moveTabTo,
  moveToGroup,
  navigateScreen,
  openInGroup,
  openOrFocusScreen,
  openPage,
  pageBecameDownload,
  popupClosed,
  type PageTab,
  type ScreenTab,
  pageNavigated,
  pageTakesOver,
  pagesDrawnIn,
  pagesOfTab,
  patchPage,
  putUpBack,
  raiseTab,
  reopenSide,
  reopenTab,
  reorderGroup,
  reopenedTab,
  replaceTab,
  restoreGroup,
  screenMoved,
  selectTab,
  stepTrail,
  stepVisit,
  selectedTabIn,
  titleAtNavigation,
  tabShowing,
  tabNamed,
  tabToScreen,
  visitScreen,
  upTabsIn,
  upsAmong,
  type WindowTabs,
  markSignIn,
  projectsGroupUpkeep,
  linkJoins,
  outsideLinksGroupIn,
  swapSides,
  withGroupOwn,
} from "./tab-model";
import { closedGroupTabOf } from "./closed-entry";
import { visitOf } from "./tab-history";
import { type Opening } from "./tab-openers";
import { stepOf, stepStackOf } from "@/client/components/window/tab-steps";

const CHAT = StoreId.SessionSchema.parse("ses_01JAAAAAAAAAAAAAAAAAAAAAAA");
const OTHER = StoreId.SessionSchema.parse("ses_01JBBBBBBBBBBBBBBBBBBBBBBB");
const DRAFT = "new-chat-group";

function screenTab(id: string, href: string, group: string): ScreenTab {
  return { group, href, id, kind: "screen" };
}

function pageTab(id: string, url: string, group: string): PageTab {
  return { group, id, kind: "page", openedAt: 0, url };
}

/** A page drawn inside the tab named, in no group. */
function drawnPage(id: string, url: string, owner: string): PageTab {
  return { drawnIn: { tab: owner }, id, kind: "page", openedAt: 0, url };
}

function windowOf(
  tabs: readonly WindowTab[],
  activeByGroup: Record<string, string> = {},
): WindowTabs {
  return { activeByGroup, tabs };
}

/**
 * What a state reads as: each group's tabs by id, the one up starred, and
 * the pages drawn inside a surface by its member.
 */
function shape(state: WindowTabs) {
  const memberOf = (tab: WindowTab) =>
    tab.drawnIn === undefined
      ? (tab.group ?? "-")
      : drawnPageMember(tab.drawnIn);
  const groups = [...new Set(state.tabs.map(memberOf))];
  return Object.fromEntries(
    groups.map((group) => [
      group,
      state.tabs
        .filter((tab) => memberOf(tab) === group)
        .map((tab) =>
          selectedTabIn(state, group)?.id === tab.id ? `*${tab.id}` : tab.id,
        )
        .join(" "),
    ]),
  );
}

const THREE = windowOf([
  screenTab("a", "/apps", CHAT),
  screenTab("b", BROWSER_HREF, CHAT),
  screenTab("c", "/files", CHAT),
  screenTab("x", "/apps", OTHER),
]);

describe("selectedTabIn", () => {
  const ROOFER = ChatIdSchema.parse("2026-10-01-roofer");

  it.each([
    ["a group with none chosen has its first up", ROOFER, {}, "a"],
    ["a group has the tab chosen in it up", ROOFER, { [ROOFER]: "b" }, "b"],
    ["a draft's with none chosen has its first up", DRAFT, {}, "a"],
  ])("%s", (_case, group, activeByGroup, expected) => {
    const state = windowOf(
      [
        pageTab("a", "https://example.com/", group),
        pageTab("b", "https://example.org/", group),
      ],
      activeByGroup,
    );
    expect(selectedTabIn(state, group)?.id).toBe(expected);
  });
});

describe("selectTab", () => {
  it.each([
    ["a tab of its group", "b", { [CHAT]: "a *b c", [OTHER]: "*x" }],
    ["the tab already up", "a", { [CHAT]: "*a b c", [OTHER]: "*x" }],
    ["a tab of a group behind", "x", { [CHAT]: "*a b c", [OTHER]: "*x" }],
    ["no tab", "nope", { [CHAT]: "*a b c", [OTHER]: "*x" }],
  ])("brings up %s", (_case, id, expected) => {
    expect(shape(selectTab(THREE, id))).toEqual(expected);
  });
});

describe("closeTab", () => {
  it.each([
    ["the tab up gives way to the one before it", "c", "c", "a *b"],
    ["the first tab up gives way to the next", "a", "a", "*b c"],
    ["a tab behind leaves the one up", "c", "b", "a *c"],
    ["a group's last tab leaves it empty", "only", "only", ""],
  ])("%s", (_case, up, closing, expected) => {
    const state =
      closing === "only"
        ? windowOf([screenTab("only", "/apps", CHAT)])
        : selectTab(THREE, up);
    const closed = closeTab(state, closing);
    expect(shape(closed)[CHAT] ?? "").toBe(expected);
  });

  it.each([
    ["a draft's", DRAFT],
    ["a chat's", ChatIdSchema.parse("2026-10-01-roofer")],
  ])("leaves %s group with no tab once its last closes", (_case, group) => {
    const state = selectTab(
      windowOf([pageTab("p", "https://example.com", group)]),
      "p",
    );
    const closed = closeTab(state, "p");
    expect(closed.tabs).toEqual([]);
    expect(closed.activeByGroup).toEqual({});
  });

  it("forgets what a closed group had up", () => {
    const state = selectTab(
      windowOf([screenTab("only", "/apps", CHAT)]),
      "only",
    );
    expect(closeTab(state, "only").activeByGroup).toEqual({});
  });
});

describe("moveToGroup", () => {
  it.each([
    ["the tab up hands its place to the one before it", "c", "c", "b"],
    ["the first tab up hands it to the next", "a", "a", "b"],
    ["a tab behind leaves the one up", "c", "b", "c"],
  ])("%s", (_case, up, moving, left) => {
    const moved = moveToGroup(selectTab(THREE, up), moving, OTHER);
    expect(moved.activeByGroup[CHAT]).toBe(left);
    expect(moved.tabs.find((tab) => tab.id === moving)?.group).toBe(OTHER);
  });

  it("forgets what a group had up once its last tab leaves", () => {
    const state = selectTab(
      windowOf([screenTab("only", "/apps", CHAT)]),
      "only",
    );
    expect(moveToGroup(state, "only", OTHER).activeByGroup).toEqual({});
  });
});

describe("openOrFocusScreen", () => {
  const FILE = "/Users/me/notes/plan.md";

  it.each([
    [
      "brings up the screen tab already at the address",
      { href: BROWSER_HREF, isWaiting: false, select: true },
      { [CHAT]: "a *b c", [OTHER]: "*x" },
      "b",
    ],
    [
      "leaves a tab found behind when not asked to bring it up",
      { href: BROWSER_HREF, isWaiting: true, select: false },
      { [CHAT]: "*a b c", [OTHER]: "*x" },
      "b",
    ],
    [
      "opens a tab beside the rest at an address none is at",
      { href: "/tasks?chat=x", isWaiting: false, select: true },
      { [CHAT]: "a b c *new", [OTHER]: "*x" },
      "new",
    ],
    [
      "opens one behind when not asked to bring it up",
      { href: "/tasks?chat=x", isWaiting: true, select: false },
      { [CHAT]: "*a b c new", [OTHER]: "*x" },
      "new",
    ],
  ])("%s", (_case, ask, expected, id) => {
    const opened = openOrFocusScreen(THREE, { ...ask, group: CHAT, id: "new" });
    expect(opened.id).toBe(id);
    expect(shape(opened.state)).toEqual(expected);
  });

  it.each([
    [
      "a file whose tab has settled its layout",
      fileHref(FILE),
      `${fileHref(FILE)}&view=columns&select=plan.md`,
    ],
    [
      "a folder whose tab has a selection",
      "/files?path=&root=%2FUsers%2Fme%2Fnotes",
      "/files?path=&root=%2FUsers%2Fme%2Fnotes&select=plan.md&view=list",
    ],
    ["a task", "/tasks/s1?chat=c1", "/tasks/s1"],
  ])("finds the tab already showing %s", (_, href, walked) => {
    const state = windowOf([
      screenTab("a", BROWSER_HREF, CHAT),
      screenTab("b", walked, CHAT),
    ]);
    const opened = openOrFocusScreen(state, {
      group: CHAT,
      href,
      id: "new",
      isWaiting: false,
      select: true,
    });
    expect(opened.id).toBe("b");
    expect(shape(opened.state)).toEqual({ [CHAT]: "a *b" });
  });

  it("finds a file's tab that became the page showing the file", () => {
    const state = windowOf([pageTab("p", `file://${FILE}`, CHAT)]);
    const opened = openOrFocusScreen(state, {
      group: CHAT,
      href: fileHref(FILE),
      id: "new",
      isWaiting: false,
      select: true,
    });
    expect(opened.id).toBe("p");
    expect(opened.state.tabs).toHaveLength(1);
  });

  it("tells a group waiting behind with its new tab up where to go, in that tab", () => {
    const state = windowOf([
      {
        ...screenTab("home", NEW_TAB_HREF, DRAFT),
        history: { entries: ["/browser", NEW_TAB_HREF], index: 1 },
      },
    ]);
    const opened = openOrFocusScreen(state, {
      group: DRAFT,
      href: "/apps",
      id: "new",
      isWaiting: true,
      select: true,
    });
    expect(opened.id).toBe("home");
    expect(opened.state.tabs).toEqual([
      {
        future: [],
        group: DRAFT,
        href: "/apps",
        id: "home",
        kind: "screen",
      },
    ]);
  });

  it.each([
    ["a group of one side", [], "home"],
    [
      "a split",
      [{ ...screenTab("right", "/activity", DRAFT), side: 1 }],
      undefined,
    ],
  ] as const)("finds the blank new tab up in %s", (_case, beside, found) => {
    const state = windowOf([screenTab("home", NEW_TAB_HREF, DRAFT), ...beside]);
    expect(blankUpIn(state, DRAFT)?.id).toBe(found);
  });

  it("finds none where the tab up has gone somewhere", () => {
    const state = windowOf([screenTab("at", "/activity", DRAFT)]);
    expect(blankUpIn(state, DRAFT)).toBeUndefined();
  });

  it("leaves a new tab on a side of a split waiting behind as it is", () => {
    const state = windowOf([
      screenTab("home", NEW_TAB_HREF, DRAFT),
      { ...screenTab("right", "/activity", DRAFT), side: 1 },
    ]);
    const opened = openOrFocusScreen(state, {
      group: DRAFT,
      href: "/apps",
      id: "new",
      isWaiting: true,
      select: true,
    });
    expect(opened.id).toBe("new");
    expect(opened.state.tabs.find((tab) => tab.id === "home")).toEqual(
      state.tabs[0],
    );
  });
});

describe("a screen tab's own history", () => {
  const folder = "/files?path=notes%2F&root=~";
  const file = fileHref("/Users/me/notes/plan.md");

  it("walks on, back, and nowhere past its start", () => {
    const walked = visitScreen(
      windowOf([screenTab("t", folder, CHAT)]),
      "t",
      file,
    );
    expect(walked.tabs[0]).toMatchObject({
      href: file,
      history: { entries: [folder, file], index: 1 },
    });
    const back = stepTrail(walked, "t", -1);
    expect(back.href).toBe(folder);
    expect(back.state.tabs[0]).toMatchObject({
      history: { entries: [folder, file], index: 0 },
      href: folder,
    });
    expect(stepTrail(back.state, "t", -1).href).toBeUndefined();
    // Somewhere new from a step back drops what was ahead.
    const elsewhere = visitScreen(back.state, "t", "/apps");
    expect(elsewhere.tabs[0]).toMatchObject({
      history: { entries: [folder, "/apps"], index: 1 },
    });
  });

  it("follows its router, and changes nothing when the router is where the tab is", () => {
    const state = windowOf([screenTab("t", folder, CHAT)]);
    const moved = screenMoved(state, "t", {
      history: { entries: [folder, file], index: 1 },
      href: file,
    });
    expect(moved.tabs[0]).toMatchObject({ href: file });
    expect(
      screenMoved(moved, "t", {
        history: { entries: [folder, file], index: 1 },
        href: file,
      }),
    ).toBe(moved);
  });

  it("stays put at the address it already stands on, however it is spelled", () => {
    const state = windowOf([screenTab("t", "/files?root=~&path=", CHAT)]);
    expect(visitScreen(state, "t", "/files?path=&root=%7E")).toBe(state);
  });
});

describe("crossing between a page and a screen", () => {
  it("turns the page up into a screen, and back into the same page", () => {
    const page = pageTab("guest", "https://example.com", CHAT);
    const onScreen = navigateScreen(windowOf([page]), {
      group: CHAT,
      href: "/files",
      id: "screen",
    });
    expect(onScreen.tabs).toHaveLength(1);
    expect(onScreen.tabs[0]).toMatchObject({
      href: "/files",
      id: "guest",
      kind: "screen",
      visitId: "screen",
    });
    const back = stepVisit(onScreen, "guest", -1);
    expect(back.state.tabs[0]).toMatchObject({ id: "guest", kind: "page" });
    const forward = stepVisit(back.state, "guest", 1);
    expect(forward.state.tabs[0]).toMatchObject({
      href: "/files",
      kind: "screen",
    });
  });

  it("sends a page tab named by its id to a screen, the page a step back", () => {
    const page = pageTab("guest", "https://example.com", CHAT);
    const other = screenTab("beside", "/apps", CHAT);
    const onScreen = tabToScreen(windowOf([page, other]), {
      href: "/files?path=&root=%7E%2FDocuments",
      id: "guest",
      newId: "screen",
    });
    expect(onScreen.tabs[0]).toMatchObject({
      href: "/files?path=&root=%7E%2FDocuments",
      id: "guest",
      kind: "screen",
      visitId: "screen",
    });
    expect(onScreen.tabs[1]).toBe(other);
    expect(stepVisit(onScreen, "guest", -1).state.tabs[0]).toMatchObject({
      id: "guest",
      kind: "page",
    });
  });

  it("keeps a step up in its group behind the one on screen", () => {
    const state = selectTab(
      windowOf([
        screenTab("one", "/apps", DRAFT),
        pageTab("two", "https://example.com", DRAFT),
      ]),
      "two",
    );
    const onScreen = navigateScreen(state, {
      group: DRAFT,
      href: "/files",
      id: "files",
    });
    const back = stepVisit(onScreen, "two", -1).state;
    expect(shape(back)).toEqual({ [DRAFT]: "one *two" });
  });
});

describe("openPage", () => {
  const PAGE = { id: "p", openedAt: 0, url: "https://example.com" };

  it("shows the page in a tab's place, under the tab's id, as what its group has up", () => {
    const opened = openPage(THREE, {
      group: undefined,
      page: PAGE,
      replacing: THREE.tabs[1],
      select: false,
    });
    expect(shape(opened)).toEqual({ [CHAT]: "a *b c", [OTHER]: "*x" });
    expect(opened.tabs[1]).toMatchObject({
      id: "b",
      kind: "page",
      visitId: "p",
    });
    expect(opened.tabs[1]?.past?.map((visit) => visit.visitId)).toEqual(["b"]);
  });

  it.each([
    ["up when asked", true, { [CHAT]: "*a b c", [OTHER]: "x *p" }],
    ["behind otherwise", false, { [CHAT]: "*a b c", [OTHER]: "*x p" }],
  ])("joins a group with nothing behind it, %s", (_case, select, expected) => {
    const opened = openPage(THREE, { group: OTHER, page: PAGE, select });
    expect(shape(opened)).toEqual(expected);
    const stack = stepStackOf(opened.tabs.at(-1), {
      guest: { canGoBack: false, canGoForward: false },
    });
    expect(stepOf(stack, "back")).toBeUndefined();
  });

  it("lands right after the tab named", () => {
    const opened = openPage(THREE, {
      after: "a",
      group: CHAT,
      page: PAGE,
      select: false,
    });
    expect(shape(opened)).toEqual({ [CHAT]: "*a p b c", [OTHER]: "*x" });
  });
});

describe("addScreen", () => {
  it.each([
    ["at the group's end", undefined, "*a b c d"],
    ["right after the tab named", "a", "*a d b c"],
  ])("opens a screen %s", (_case, after, expected) => {
    const opened = addScreen(THREE, {
      after,
      group: CHAT,
      href: "/files",
      id: "d",
      select: false,
    });
    expect(shape(opened)[CHAT]).toBe(expected);
  });
});

describe("a page announcing itself", () => {
  const state = windowOf([
    { ...pageTab("p", "https://a.example", CHAT), title: "A" },
  ]);

  it.each([
    ["the same title", { title: "A" }, true],
    ["a new title", { title: "B" }, false],
    ["its icon gone", { favicon: undefined }, true],
  ])(
    "with %s changes the tabs only when something differs",
    (_case, changes, same) => {
      expect(patchPage(state, "p", changes) === state).toBe(same);
    },
  );

  it.each([
    ["a new document at another address", true, "https://b.example", undefined],
    ["a reload of the same address", true, "https://a.example", "a.example"],
    ["a move inside the document", false, "https://b.example", "a.example"],
  ])(
    "keeps the guest's title through %s only when it is the page's",
    (_case, isNewDocument, url, title) => {
      expect(
        titleAtNavigation({
          guestTitle: "a.example",
          isNewDocument,
          url,
          was: "https://a.example",
        }),
      ).toBe(title);
    },
  );

  it("drops what was ahead of a page that went somewhere new", () => {
    const ahead = windowOf([
      {
        ...pageTab("p", "https://a.example", CHAT),
        future: [visitOf(screenTab("f", "/apps", CHAT))],
      },
    ]);
    expect(pageNavigated(ahead, "p").tabs[0]?.future).toEqual([]);
    expect(pageNavigated(state, "p")).toBe(state);
    expect(
      pageNavigated(state, "p", "https://b.example").tabs[0],
    ).toMatchObject({
      url: "https://b.example",
    });
  });
});

describe("dropGroup", () => {
  it("drops a group and what it had up, and changes nothing for a group it never had", () => {
    const state = selectTab(THREE, "x");
    expect(shape(dropGroup(state, OTHER))).toEqual({ [CHAT]: "*a b c" });
    expect(dropGroup(state, OTHER).activeByGroup).toEqual({});
    expect(dropGroup(state, "nobody")).toBe(state);
  });
});

describe("reorderGroup", () => {
  it.each([
    ["every tab named", ["c", "a", "b"], "c a b"],
    ["some tabs named, as one side's strip names them", ["c", "a"], "c b a"],
    ["a tab the group lacks named", ["c", "z"], "a b c"],
  ])("with %s", (_case, keys, expected) => {
    const order = reorderGroup(THREE, CHAT, keys)
      .tabs.filter((tab) => tab.group === CHAT)
      .map((tab) => tab.id)
      .join(" ");
    expect(order).toBe(expected);
  });
});

describe("reopenTab", () => {
  it.each([
    ["first", 0, "*r a b c"],
    ["between", 1, "a *r b c"],
    ["last", 3, "a b c *r"],
    ["past the tabs left", 9, "a b c *r"],
  ])("puts a tab back %s in its group, up", (_case, index, expected) => {
    const state = reopenTab(THREE, {
      index,
      tab: screenTab("r", "/apps", CHAT),
    });
    expect(shape(state)[CHAT]).toBe(expected);
    expect(shape(state)[OTHER]).toBe("*x");
  });

  it("puts a tab back behind what is up when it is not to come up", () => {
    const state = reopenTab(THREE, {
      index: 1,
      select: false,
      tab: screenTab("r", "/apps", CHAT),
    });
    expect(shape(state)[CHAT]).toBe("*a r b c");
  });

  it("puts a tab back in a group with none left", () => {
    const state = reopenTab(windowOf([screenTab("x", "/apps", OTHER)]), {
      index: 2,
      tab: screenTab("r", "/apps", CHAT),
    });
    expect(shape(state)).toEqual({ [CHAT]: "*r", [OTHER]: "*x" });
  });
});

describe("closeGroupTab", () => {
  it("keeps a group's tab on the window's closed list through what the window keeps", () => {
    const tab = { ...pageTab("p", "https://example.com/", CHAT), past: [] };
    const closed = closeGroupTab(emptyTabsModel(), {
      id: TabIdSchema.parse("closed"),
      index: 2,
      pathname: `/chats/${CHAT}`,
      tab,
    });
    const kept = TabsModelSchema.parse(
      JSON.parse(JSON.stringify(closed)),
    ).recentlyClosed;
    expect(kept.map((entry) => entry.index)).toEqual([2]);
    expect(kept.map(closedGroupTabOf)).toEqual([tab]);
  });

  it("reads no group's tab from a closed tab of the window's own", () => {
    expect(closedGroupTabOf({})).toBeUndefined();
    expect(closedGroupTabOf({ groupTab: { id: "p" } })).toBeUndefined();
  });

  it.each([
    ["a new tab", screenTab("n", NEW_TAB_HREF, DRAFT), true],
    [
      "a new tab come back from a page",
      {
        ...screenTab("n", NEW_TAB_HREF, DRAFT),
        past: [visitOf(pageTab("p", "", DRAFT))],
      },
      false,
    ],
    ["a folder", screenTab("f", "/files", DRAFT), false],
    [
      "a project's page, which a new tab never gives back",
      screenTab("p", "/chats?project=travel", DRAFT),
      false,
    ],
  ])("counts %s as blank: %s", (_case, tab, isBlank) => {
    expect(isBlankNewTab(tab)).toBe(isBlank);
  });
});

describe("agentCloseKeeps", () => {
  const agent = ChatIdSchema.parse("2026-11-16-scratch");
  const agentPage = {
    ...pageTab("p", "https://example.com", DRAFT),
    openedBy: agent,
  };
  const agentFolder = { ...screenTab("f", "/files", DRAFT), openedBy: agent };
  const pressed = new Set(["pressed", "drawn"]);
  const pressedPage = { ...agentPage, id: "pressed" };
  const personsPage = pageTab("mine", "https://example.com", DRAFT);
  const agentFile = {
    ...screenTab("file", fileHref("/Users/casey/site/a.html"), DRAFT),
    openedBy: agent,
  };
  // The page the file tab draws, which the person typed into.
  const drawn = {
    ...drawnPage("hosted", "file:///Users/casey/site/a.html", "file"),
    visitId: "drawn",
  };

  it.each([
    ["a page an agent opened", false, [agentPage]],
    ["a folder an agent opened", false, [agentFolder]],
    ["a page an agent opened that the person pressed in", true, [pressedPage]],
    [
      "a file an agent opened whose page the person pressed in",
      true,
      [agentFile],
    ],
    ["the person's own page", true, [personsPage]],
    ["a group of only an agent's tabs", false, [agentPage, agentFolder]],
    ["a group with one of the person's tabs", true, [agentPage, personsPage]],
    [
      "a group with a page the person pressed in",
      true,
      [agentFolder, pressedPage],
    ],
  ])("%s goes on the closed list: %s", (_case, keeps, tabs) => {
    expect(
      agentCloseKeeps(tabs, (tab) =>
        pagesOfTab(tab, pagesDrawnIn([drawn])).some((id) => pressed.has(id)),
      ),
    ).toBe(keeps);
  });
});

describe("replaceTab", () => {
  it("keeps the tab's place, its group, and whether it was up", () => {
    const state = selectTab(THREE, "b");
    const replaced = replaceTab(state, "b", {
      group: undefined,
      href: "/files",
      id: "b2",
      kind: "screen",
    });
    expect(shape(replaced)).toEqual({ [CHAT]: "a *b2 c", [OTHER]: "*x" });
  });
});

describe("pageTakesOver", () => {
  const FOLDER = "/Users/casey/site";
  const FILE = `${FOLDER}/a.html`;
  const fileScreen = fileHref(FILE);
  const folderScreen = `/files?path=&root=${encodeURIComponent(FOLDER)}`;

  // The page's own record still names the file when the page moves on: what
  // the tab stands on is the address the page went to, and back from there
  // is the file, not the folder the file was opened from.
  it("puts the page in the tab's place at the address it went to, with the file behind it", () => {
    const next = pageTakesOver(
      windowOf(
        [
          {
            group: CHAT,
            href: fileScreen,
            id: "finder",
            kind: "screen",
            history: { entries: [folderScreen, fileScreen], index: 1 },
          },
          drawnPage("page", `file://${FILE}`, "finder"),
        ],
        { [CHAT]: "finder" },
      ),
      { page: "page", tab: "finder", url: "https://example.com/" },
    );
    expect(shape(next)).toEqual({ [CHAT]: "*finder" });
    const [tab] = next.tabs;
    expect(tab).toMatchObject({
      group: CHAT,
      id: "finder",
      kind: "page",
      url: "https://example.com/",
      visitId: "page",
    });
    expect(tab?.past?.at(-1)).toMatchObject({
      history: { entries: [folderScreen, fileScreen], index: 1 },
      href: fileScreen,
    });
  });
});

/**
 * A group's sides as they read: each side's tabs by id with its up one
 * starred, the side with the keyboard led by `>`.
 */
function sidesOf(state: WindowTabs, group: string) {
  const layout = groupLayoutOf(state, group);
  return layout.sides.map(
    (side, index) =>
      (index === layout.focused ? "> " : "") +
      side.tabs
        .map((tab) => (tab.id === side.up ? `*${tab.id}` : tab.id))
        .join(" "),
  );
}

const GROUP = "group:1";
const ROOFER = ChatIdSchema.parse("2026-10-01-roofer");

/** One group of two sides: a and b on the left, the chat c and d on the right, the keyboard there on c. */
function twoSides(): WindowTabs {
  return {
    activeByGroup: { [GROUP]: "c" },
    besideByGroup: { [GROUP]: "b" },
    tabs: [
      screenTab("a", "/apps", GROUP),
      screenTab("b", "/files", GROUP),
      { ...screenTab("c", `/chats/${ROOFER}`, GROUP), side: 1 },
      { ...screenTab("d", BROWSER_HREF, GROUP), side: 1 },
    ],
  };
}

describe("closeSide and reopenSide", () => {
  it.each([
    [0, false, ["> *c d"], ["a *b", "> *c d"]],
    [0, true, ["> *c d"], ["> a *b", "*c d"]],
    [1, true, ["> a *b"], ["a *b", "> c *d"]],
  ] as const)(
    "closes side %i whole and puts it back as it was, its tab up, keyboard there: %s",
    (side, focused, closed, reopened) => {
      const before = twoSides();
      const gone = closeSide(before, GROUP, side);
      expect(sidesOf(gone, GROUP)).toEqual(closed);
      const tabs = groupLayoutOf(before, GROUP).sides[side]?.tabs ?? [];
      const back = reopenSide(gone, {
        focused,
        group: GROUP,
        side,
        tabs,
        up: 1,
      });
      expect(sidesOf(back, GROUP)).toEqual(reopened);
    },
  );

  it("leaves a group of one side alone", () => {
    const one = windowOf(THREE.tabs);
    expect(closeSide(one, CHAT, 0)).toBe(one);
  });
});

describe("a closed group back", () => {
  it.each([
    ["c", "b", ["a *b", "> *c d"]],
    ["d", "a", ["*a b", "> c *d"]],
    ["a", "d", ["> *a b", "c *d"]],
  ] as const)(
    "puts up %s with the keyboard and %s beside it, as they were",
    (active, beside, expected) => {
      const before: WindowTabs = {
        ...twoSides(),
        activeByGroup: { [GROUP]: active },
        besideByGroup: { [GROUP]: beside },
      };
      expect(sidesOf(before, GROUP)).toEqual(expected);
      const kept = before.tabs;
      const ups = upsAmong(groupLayoutOf(before, GROUP), kept);
      const back = restoreGroup(
        { activeByGroup: {}, tabs: [] },
        GROUP,
        kept,
        ups,
      );
      expect(sidesOf(back, GROUP)).toEqual(expected);
    },
  );

  it("names nothing up when the tab with the keyboard is not kept", () => {
    const layout = groupLayoutOf(twoSides(), GROUP);
    expect(upsAmong(layout, [screenTab("a", "/apps", GROUP)])).toBeUndefined();
  });
});

describe("closedSidesOf", () => {
  const ids = (sides: ReturnType<typeof closedSidesOf>) =>
    sides?.map((side) =>
      side.tabs.map((tab) => (tab.id === side.up ? `*${tab.id}` : tab.id)),
    );

  it("lays a closed group out as a reopen does, each side with its tab up", () => {
    const before = twoSides();
    const ups = upsAmong(groupLayoutOf(before, GROUP), before.tabs);
    expect(ids(closedSidesOf({ groupTabs: before.tabs, ups }))).toEqual([
      ["a", "*b"],
      ["*c", "d"],
    ]);
  });

  it("draws a closed side alone, and a lone tab", () => {
    const [a, b] = twoSides().tabs;
    expect(
      ids(closedSidesOf({ groupTabs: [a, b], index: 1, side: 0 })),
    ).toEqual([["a", "*b"]]);
    expect(ids(closedSidesOf({ groupTab: a }))).toEqual([["*a"]]);
    expect(closedSidesOf({})).toBeUndefined();
  });
});

describe("a group's sides", () => {
  it("reads one side with its first tab up, and two with an up each", () => {
    expect(sidesOf(windowOf(THREE.tabs), CHAT)).toEqual(["> *a b c"]);
    expect(sidesOf(twoSides(), GROUP)).toEqual(["a *b", "> *c d"]);
  });

  it("names the tab up across from a tab, and none in a group of one side", () => {
    expect(besideOf(twoSides(), "d")?.id).toBe("b");
    expect(besideOf(twoSides(), "a")?.id).toBe("c");
    expect(besideOf(windowOf(THREE.tabs), "a")).toBeUndefined();
  });

  it("opens a tab right after the one named, on its side", () => {
    const opened = openInGroup(twoSides(), screenTab("n", "/apps", GROUP), {
      after: "a",
      group: GROUP,
      select: true,
    });
    expect(sidesOf(opened, GROUP)).toEqual(["> a *n b", "*c d"]);
  });

  it("opens on the side with the keyboard when no tab is named, behind unless chosen", () => {
    const opened = openInGroup(twoSides(), screenTab("n", "/apps", GROUP), {
      group: GROUP,
    });
    expect(sidesOf(opened, GROUP)).toEqual(["a *b", "> *c d n"]);
  });

  it("makes the second side for a tab opened on the other side of a group of one", () => {
    const opened = openInGroup(
      windowOf(THREE.tabs),
      screenTab("n", "/apps", CHAT),
      { after: "a", group: CHAT, select: true, side: "other" },
    );
    expect(sidesOf(opened, CHAT)).toEqual(["*a b c", "> *n"]);
  });

  it("moves a tab to the other side and back, a side it empties closing", () => {
    const moved = moveTabTo(windowOf(THREE.tabs), {
      group: CHAT,
      id: "c",
      select: true,
      side: 1,
    });
    expect(sidesOf(moved, CHAT)).toEqual(["*a b", "> *c"]);
    const back = moveTabTo(moved, { group: CHAT, id: "c", side: 0 });
    expect(sidesOf(back, CHAT)).toEqual(["> *a b c"]);
  });

  it.each([
    ["its own group's tab", "c", ["> *c", "*a b"]],
    ["another group's tab", "x", ["> *x", "*a b c"]],
  ])("makes a left side of %s, the others moving right", (_, id, sides) => {
    const split = moveTabTo(THREE, {
      group: CHAT,
      id,
      select: true,
      side: 0,
      split: true,
    });
    expect(sidesOf(split, CHAT)).toEqual(sides);
  });

  it.each([false, true])(
    "marks a tab moved from another group with that group, and keeps it within one (split %s)",
    (split) => {
      const moved = moveTabTo(THREE, { group: CHAT, id: "x", side: 0, split });
      const tab = moved.tabs.find((each) => each.id === "x");
      expect(tab?.movedFrom).not.toBeUndefined();
      expect(tab?.movedFrom).not.toBe(CHAT);
      const within = moveTabTo(moved, { group: CHAT, id: "x", side: 1 });
      expect(within.tabs.find((each) => each.id === "x")?.movedFrom).toBe(
        tab?.movedFrom,
      );
    },
  );

  it("moves a tab within its side to a place", () => {
    const moved = moveTabTo(twoSides(), {
      group: GROUP,
      id: "d",
      index: 0,
      side: 1,
    });
    expect(sidesOf(moved, GROUP)).toEqual(["a *b", "> d *c"]);
  });

  it("leaves the other side whole when a side's last tab closes", () => {
    const closed = closeTab(closeTab(twoSides(), "a"), "b");
    expect(sidesOf(closed, GROUP)).toEqual(["> *c d"]);
  });

  it("joins two sides into one, the left side's tabs first, the tab up with the keyboard still up", () => {
    const [a, b, c, d] = twoSides().tabs;
    const interleaved: WindowTabs = {
      ...twoSides(),
      tabs: [c, a, d, b].filter((tab) => tab !== undefined),
    };
    expect(sidesOf(joinSides(interleaved, GROUP), GROUP)).toEqual([
      "> a b *c d",
    ]);
  });

  it("swaps the sides, each side's tab up and the keyboard staying with their tabs, the gutter and chat side going with them", () => {
    const before = withGroupOwn(twoSides(), GROUP, {
      chatSide: 1,
      share: 0.3,
      sideWidth: { at: 0, width: 420 },
    });
    const swapped = swapSides(before, GROUP);
    expect(sidesOf(swapped, GROUP)).toEqual(["> *c d", "a *b"]);
    expect(swapped.groups?.[GROUP]).toEqual({
      chatSide: 0,
      share: 0.7,
      sideWidth: { at: 1, width: 420 },
    });
    expect(sidesOf(swapSides(swapped, GROUP), GROUP)).toEqual(
      sidesOf(before, GROUP),
    );
  });

  it("leaves a group of one side as it is", () => {
    const joined = joinSides(twoSides(), GROUP);
    expect(swapSides(joined, GROUP)).toBe(joined);
  });

  it("moves the keyboard to the other side, its tab up with it", () => {
    expect(sidesOf(focusSide(twoSides(), GROUP, 0), GROUP)).toEqual([
      "> a *b",
      "*c d",
    ]);
  });

  it("puts each side's tab up back, and the keyboard on its side, as a canceled drag does", () => {
    const before = twoSides();
    const up = upTabsIn(before, GROUP);
    // The other side's tab up with the keyboard, then its neighbor.
    const moved = selectTab(selectTab(before, "a"), "d");
    expect(sidesOf(moved, GROUP)).toEqual(["*a b", "> c *d"]);
    expect(sidesOf(putUpBack(moved, GROUP, up), GROUP)).toEqual([
      "a *b",
      "> *c d",
    ]);
  });

  it("leaves a tab closed since closed, and changes nothing without the keyboard's tab", () => {
    const up = upTabsIn(twoSides(), GROUP);
    const besideGone = closeTab(selectTab(twoSides(), "d"), "b");
    expect(sidesOf(putUpBack(besideGone, GROUP, up), GROUP)).toEqual([
      "*a",
      "> *c d",
    ]);
    const activeGone = closeTab(twoSides(), "c");
    expect(putUpBack(activeGone, GROUP, up)).toBe(activeGone);
  });

  it("raises a tab on the side without the keyboard and leaves the keyboard where it is", () => {
    expect(sidesOf(raiseTab(twoSides(), "a"), GROUP)).toEqual([
      "*a b",
      "> *c d",
    ]);
  });
});

describe("a chat's tab sent somewhere else", () => {
  const PAGE = { id: "p", openedAt: 0, url: "https://lighthouse.test/" };

  it("takes the page in its place, the chat a step back", () => {
    const state = twoSides();
    const opened = openPage(state, {
      group: GROUP,
      page: PAGE,
      replacing: state.tabs[2],
      select: false,
    });
    expect(sidesOf(opened, GROUP)).toEqual(["a *b", "> *c d"]);
    expect(opened.tabs[2]?.past?.map((visit) => visit.visitId)).toEqual(["c"]);
  });

  it.each([
    [
      "sent there",
      (state: WindowTabs) =>
        tabToScreen(state, { href: "/chat-list", id: "c", newId: "h" }),
    ],
    [
      "up as a screen is opened in place",
      (state: WindowTabs) =>
        navigateScreen(state, { group: GROUP, href: "/chat-list", id: "h" }),
    ],
  ])("walks to a screen %s, the chat a step back", (_case, send) => {
    const opened = send(twoSides());
    expect(sidesOf(opened, GROUP)).toEqual(["a *b", "> *c d"]);
    expect(opened.tabs[2]).toMatchObject({
      history: { entries: [`/chats/${ROOFER}`, "/chat-list"], index: 1 },
      href: "/chat-list",
      id: "c",
    });
  });

  it("stays as it is, sent to its own chat", () => {
    const state = twoSides();
    expect(
      tabToScreen(state, { href: `/chats/${ROOFER}`, id: "c", newId: "h" }),
    ).toBe(state);
  });
});

describe("pageBecameDownload", () => {
  it("closes a tab that showed nothing else when its strip has another", () => {
    const state = selectTab(
      windowOf([
        pageTab("opener", "https://example.com", CHAT),
        pageTab("dl", "https://example.com/a.zip", CHAT),
      ]),
      "dl",
    );

    expect(pageBecameDownload(state, "dl").tabs.map((tab) => tab.id)).toEqual([
      "opener",
    ]);
  });

  it("keeps a strip's only tab", () => {
    const state = windowOf([pageTab("dl", "https://example.com/a.zip", CHAT)]);

    expect(pageBecameDownload(state, "dl")).toBe(state);
  });

  it("takes a tab back to what it showed, leaving the page out of its history", () => {
    const state = windowOf([
      {
        ...pageTab("dl", "https://example.com/a.zip", CHAT),
        past: [visitOf(screenTab("new", NEW_TAB_HREF, CHAT))],
      },
      pageTab("other", "https://example.com", CHAT),
    ]);

    const [tab] = pageBecameDownload(state, "dl").tabs;

    expect(tab).toMatchObject({
      href: NEW_TAB_HREF,
      id: "dl",
      past: [],
      visitId: "new",
    });
    expect(tab?.future).toBeUndefined();
  });

  it("leaves a screen tab alone", () => {
    const state = windowOf([
      screenTab("s", NEW_TAB_HREF, CHAT),
      pageTab("p", "https://example.com", CHAT),
    ]);

    expect(pageBecameDownload(state, "s")).toBe(state);
  });
});

describe("popupClosed", () => {
  const tabs = [
    pageTab("opener", "https://example.com", CHAT),
    pageTab("other", "https://example.com/b", CHAT),
    pageTab("popup", "https://example.com/sign-in", CHAT),
  ];

  it("closes the popup's tab and brings the opener up when the popup was up", () => {
    const after = popupClosed(
      selectTab(windowOf(tabs), "popup"),
      "popup",
      "opener",
    );

    expect(after.tabs.map((tab) => tab.id)).toEqual(["opener", "other"]);
    expect(after.activeByGroup[CHAT]).toBe("opener");
  });

  it("leaves the tab up alone when the popup was behind", () => {
    const after = popupClosed(
      selectTab(windowOf(tabs), "other"),
      "popup",
      "opener",
    );

    expect(after.activeByGroup[CHAT]).toBe("other");
  });

  it("changes nothing for a tab already closed", () => {
    const state = windowOf(tabs.slice(0, 2));

    expect(popupClosed(state, "popup", "opener")).toBe(state);
  });
});

// A built-in page asked for again (Settings from Cmd+,) comes up only in a
// group that is just its tab: a group the person added a tab or a side to is
// theirs, and the page opens as a group of its own beside it.
describe("a built-in page's own group", () => {
  const ALONE = "settings-alone";
  const state = windowOf([
    screenTab("chat", `/chats/${CHAT}`, CHAT),
    { ...screenTab("split", "/settings/permissions", CHAT), side: 1 },
    screenTab("note", "/release-notes", OTHER),
    screenTab("among", "/settings/general", OTHER),
    screenTab("alone", "/settings/models", ALONE),
  ]);

  it("is found past groups with other tabs or a second side", () => {
    expect(groupsOfOneTab(state, [CHAT, OTHER, ALONE])).toEqual([ALONE]);
    expect(
      tabShowing(
        state,
        groupsOfOneTab(state, [CHAT, OTHER, ALONE]),
        "/settings",
        { exact: true, onScreen: CHAT },
      )?.id,
    ).toBe("alone");
  });

  it("is none where every Settings tab shares its group", () => {
    expect(
      tabShowing(state, groupsOfOneTab(state, [CHAT, OTHER]), "/settings", {
        exact: true,
      }),
    ).toBeUndefined();
  });
});

// Something handed over from outside the app comes up in the tab already
// showing exactly it, in whichever of the window's groups has one.
describe("tabShowing, exact", () => {
  const NOTES = "/Users/mac-user/Work/notes.md";
  const state = windowOf([
    screenTab("folder", "/files?path=&root=%2FUsers%2Fmac-user%2FWork", CHAT),
    screenTab(
      "file",
      `/files?file=${encodeURIComponent(NOTES)}&path=&root=~&view=columns`,
      OTHER,
    ),
    pageTab("page", "file:///Users/mac-user/Work/page.html", OTHER),
    screenTab("settings", "/settings/general", DRAFT),
    screenTab("site", BROWSER_HREF, CHAT),
    screenTab("new-chat", "/chats?draft=d1", OTHER),
  ]);
  const groups = [CHAT, OTHER, DRAFT];

  it.each([
    ["a file in another group", fileHref(NOTES), "file"],
    ["a draft a new tab is writing", "/chats?draft=d1", "new-chat"],
    ["a folder", "/files?path=&root=%2FUsers%2Fmac-user%2FWork", "folder"],
    [
      "a file whose tab became its page",
      fileHref("/Users/mac-user/Work/page.html"),
      "page",
    ],
    ["another part of Settings", "/settings/models", "settings"],
  ])("finds %s", (_case, href, expected) => {
    expect(tabShowing(state, groups, href, { exact: true })?.id).toBe(expected);
  });

  it.each([
    ["a file in a folder a tab shows", fileHref("/Users/mac-user/Work/a.md")],
    ["the browser's start, which is not one thing", BROWSER_HREF],
  ])("finds nothing for %s", (_case, href) => {
    expect(tabShowing(state, groups, href, { exact: true })).toBeUndefined();
  });

  it("looks only in the groups given", () => {
    expect(
      tabShowing(state, [CHAT], fileHref(NOTES), { exact: true }),
    ).toBeUndefined();
  });

  it("looks in the group on screen first", () => {
    const twice = windowOf([
      ...state.tabs,
      screenTab("again", fileHref(NOTES), DRAFT),
    ]);
    expect(
      tabShowing(twice, groups, fileHref(NOTES), {
        exact: true,
        onScreen: DRAFT,
      })?.id,
    ).toBe("again");
    expect(
      tabShowing(twice, groups, fileHref(NOTES), { exact: true })?.id,
    ).toBe("file");
  });
});

describe("pageBecomesFile", () => {
  const FILE = "/Users/casey/site/a.html";
  const apps = screenTab("apps", "/apps", CHAT);
  const before = visitOf(apps);
  const toFile = { href: fileHref(FILE), id: "file" };

  // The page tab goes on as the file's tab under its own id, keeping what it
  // showed before the page; its guest goes on as the page the file tab
  // draws, a record of its own.
  it("shows the file in the page's tab and keeps the page as the one it draws", () => {
    const next = pageBecomesFile(
      windowOf(
        [
          { ...pageTab("page", `file://${FILE}`, CHAT), past: [before] },
          pageTab("other", "https://example.com/", CHAT),
        ],
        { [CHAT]: "page" },
      ),
      { file: toFile, hosted: "hosted", page: "page" },
    );
    expect(shape(next)).toEqual({
      [CHAT]: "*page other",
      "page:page": "hosted",
    });
    expect(next.tabs[0]).toMatchObject({
      group: CHAT,
      href: fileHref(FILE),
      id: "page",
      kind: "screen",
      past: [before],
      visitId: "file",
    });
    expect(next.tabs.at(-1)).toEqual({
      ...drawnPage("hosted", `file://${FILE}`, "page"),
      visitId: "page",
    });
  });

  // A side kept in the step back would split a group closed to one side.
  it("keeps the side it stands on out of the step back", () => {
    const next = pageBecomesFile(
      windowOf(
        [
          pageTab("left", "https://example.com/", CHAT),
          { ...pageTab("page", `file://${FILE}`, CHAT), side: 1 },
        ],
        { [CHAT]: "page" },
      ),
      {
        file: toFile,
        hosted: "hosted",
        left: { id: "was", url: "https://example.org/" },
        page: "page",
      },
    );
    const back = stepVisit(closeTab(next, "left"), "page", -1).state;
    expect(back.tabs.find((tab) => tab.visitId === "was")).not.toHaveProperty(
      "side",
    );
  });

  // Back from the file goes to the site the page left, as a page of its
  // own: the guest went with the file.
  it("puts what the page showed before a step back in the tab's history", () => {
    const next = pageBecomesFile(
      windowOf([pageTab("page", `file://${FILE}`, CHAT)], { [CHAT]: "page" }),
      {
        file: toFile,
        hosted: "hosted",
        left: { id: "site", title: "Example", url: "https://example.com/" },
        page: "page",
      },
    );
    expect(next.tabs[0]).toMatchObject({
      past: [
        {
          kind: "page",
          openedAt: 0,
          title: "Example",
          url: "https://example.com/",
          visitId: "site",
        },
      ],
    });
  });

  // The agent's page is the same page through a file and out again.
  it("keeps the chat whose agent opened it, and so does the page leaving", () => {
    const file = pageBecomesFile(
      windowOf(
        [{ ...pageTab("page", `file://${FILE}`, CHAT), openedBy: ROOFER }],
        { [CHAT]: "page" },
      ),
      { file: toFile, hosted: "hosted", page: "page" },
    );
    expect(file.tabs[0]).toMatchObject({ id: "page", openedBy: ROOFER });
    const site = pageTakesOver(file, {
      page: "hosted",
      tab: "page",
      url: "https://example.com/",
    });
    expect(site.tabs).toMatchObject([
      { id: "page", kind: "page", openedBy: ROOFER },
    ]);
  });

  it("keeps a file tab's own mark when the page it drew has none", () => {
    const site = pageTakesOver(
      windowOf([
        { ...screenTab("file", fileHref(FILE), CHAT), openedBy: ROOFER },
        drawnPage("page", `file://${FILE}`, "file"),
      ]),
      { page: "page", tab: "file", url: "https://example.com/" },
    );
    expect(site.tabs).toMatchObject([
      { id: "file", openedBy: ROOFER, visitId: "page" },
    ]);
  });

  it("leaves a tab that is no page as it is", () => {
    const state = windowOf([apps]);
    expect(
      pageBecomesFile(state, {
        file: toFile,
        hosted: "hosted",
        page: "apps",
      }),
    ).toBe(state);
  });
});

describe("fileTabWalked", () => {
  const A = fileHref("/Users/casey/site/a.html");
  const B = fileHref("/Users/casey/site/b.html");

  it.each([
    ["in the current entry's place", true, { entries: [B], index: 0 }],
    ["as a step of its own", false, { entries: [A, B], index: 1 }],
  ])("walks a file tab %s", (_case, replace, history) => {
    const next = fileTabWalked(windowOf([screenTab("f", A, CHAT)]), "f", B, {
      replace,
    });
    expect(next.tabs[0]).toMatchObject({ history, href: B });
  });
});

describe("a tab marked as an app's sign-in page", () => {
  const pages = (...ids: string[]) => ({
    activeByGroup: {},
    groups: {},
    tabs: ids.map((id) => ({
      group: "g",
      id,
      kind: "page" as const,
      openedAt: 1,
    })),
  });
  const marks = (state: ReturnType<typeof markSignIn>) =>
    state.tabs.map((tab) => tab.signIn?.slug ?? null);

  it("is the one page for its app: marking another takes the first one's mark", () => {
    const first = markSignIn(pages("a", "b"), "a", { slug: "notes" });
    expect(marks(first)).toEqual(["notes", null]);
    expect(marks(markSignIn(first, "b", { slug: "notes" }))).toEqual([
      null,
      "notes",
    ]);
  });

  it("leaves another app's page marked, and comes off by itself", () => {
    const both = markSignIn(
      markSignIn(pages("a", "b"), "a", { slug: "notes" }),
      "b",
      { slug: "mail" },
    );
    expect(marks(both)).toEqual(["notes", "mail"]);
    expect(marks(markSignIn(both, "a", undefined))).toEqual([null, "mail"]);
  });

  it("changes nothing for a tab that is not open", () => {
    const state = pages("a");
    expect(markSignIn(state, "gone", { slug: "notes" })).toBe(state);
  });

  const opened = (
    state: WindowTabs,
    id: string,
    from: Opening,
    { select = true } = {},
  ) =>
    openInGroup(
      state,
      { group: "g", id, kind: "page", openedAt: 1 },
      { from, group: "g", select },
    );
  const link = (tab: string) => ({ reason: "link" as const, tab });
  const notes = { from: 1, slug: "notes" };
  const waiting = () => markSignIn(pages("a", "b"), "a", notes);
  const signIns = (state: WindowTabs) =>
    Object.fromEntries(
      state.tabs.flatMap(({ id, signIn }) => (signIn ? [[id, signIn]] : [])),
    );

  it("hands the sign-in to a tab its page opens in front, and takes it back as that closes", () => {
    const popup = opened(waiting(), "popup", link("a"));
    expect(signIns(popup)).toEqual({ popup: { ...notes, passedFrom: ["a"] } });
    expect(signIns(closeTab(popup, "popup"))).toEqual({ a: notes });
  });

  it("goes back through each tab it passed, past one closed since", () => {
    const second = opened(
      opened(waiting(), "first", link("a")),
      "second",
      link("first"),
    );
    expect(signIns(closeTab(second, "second"))).toEqual({
      first: { ...notes, passedFrom: ["a"] },
    });
    expect(signIns(closeTab(closeTab(second, "first"), "second"))).toEqual({
      a: notes,
    });
  });

  it.each([
    ["opened behind it", link("a"), { select: false }],
    [
      "asked of the window while it was up",
      { reason: "asked" as const, tab: "a" },
      {},
    ],
  ])("keeps the sign-in from a tab %s", (_case, from, options) => {
    expect(signIns(opened(waiting(), "new", from, options))).toEqual({
      a: notes,
    });
  });

  it("is on one tab once a closed one that had it is reopened", () => {
    const popup = opened(waiting(), "popup", link("a"));
    const reopened = popup.tabs
      .filter(({ id }) => id === "popup")
      .reduce(
        (state, tab) => reopenTab(state, { index: 2, tab }),
        closeTab(popup, "popup"),
      );
    expect(signIns(reopened)).toEqual({
      popup: { ...notes, passedFrom: ["a"] },
    });
  });
});

// Agents name a tab by one id for its whole life, whatever it shows: a page
// landing on a local HTML file, a file's page leaving for a site, a step
// back to a visit of the other kind, a move to another group, a close and
// reopen.
describe("a tab's id", () => {
  const FILE = "/Users/mac-user/site/report.html";
  const idsIn = (state: WindowTabs, group: string) =>
    state.tabs.filter((tab) => tab.group === group).map((tab) => tab.id);

  it("names the same tab as its page lands on a file and leaves for a site", () => {
    const onFile = pageBecomesFile(
      windowOf([pageTab("page", `file://${FILE}`, CHAT)], { [CHAT]: "page" }),
      {
        file: { href: fileHref(FILE), id: "file" },
        hosted: "hosted",
        page: "page",
      },
    );
    expect(tabNamed(onFile.tabs, "page")).toMatchObject({
      id: "page",
      kind: "screen",
    });
    const out = pageTakesOver(onFile, {
      page: "hosted",
      tab: "page",
      url: "https://example.com/",
    });
    expect(idsIn(out, CHAT)).toEqual(["page"]);
    expect(tabNamed(out.tabs, "page")).toMatchObject({
      id: "page",
      kind: "page",
      url: "https://example.com/",
    });
  });

  it("stays the tab's as a page opens in its place", () => {
    const opened = openPage(THREE, {
      group: undefined,
      page: { id: "p", openedAt: 0, url: "https://example.com" },
      replacing: THREE.tabs[1],
      select: false,
    });
    expect(idsIn(opened, CHAT)).toEqual(["a", "b", "c"]);
  });

  it("stays the page's as it goes to a screen, and back", () => {
    const screen = tabToScreen(
      windowOf([pageTab("page", "https://example.com/", CHAT)]),
      { href: "/apps", id: "page", newId: "apps" },
    );
    expect(idsIn(screen, CHAT)).toEqual(["page"]);
    const back = stepVisit(screen, "page", -1).state;
    expect(back.tabs).toEqual([
      expect.objectContaining({ id: "page", kind: "page" }),
    ]);
    expect(back.tabs[0]).not.toHaveProperty("visitId");
    expect(idsIn(stepVisit(back, "page", 1).state, CHAT)).toEqual(["page"]);
  });

  it("goes with the tab to another group", () => {
    const moved = moveTabTo(
      windowOf([
        { ...screenTab("file", fileHref(FILE), CHAT), visitId: "shown" },
        screenTab("b", "/apps", CHAT),
        screenTab("x", "/apps", OTHER),
      ]),
      { group: OTHER, id: "file", side: 0 },
    );
    expect(tabNamed(moved.tabs, "file")).toMatchObject({
      group: OTHER,
      id: "file",
      visitId: "shown",
    });
  });

  it("comes back with the tab reopened, showing what it showed under a visit of its own", () => {
    const tab = { ...pageTab("page", "https://example.com/", CHAT) };
    const again = reopenedTab(tab, "again");
    expect(again).toMatchObject({ id: "page", visitId: "again" });
    expect(tabNamed([again], "page")).toBe(again);
  });

  // A tab on the closed list twice, reopened from both.
  it("comes back under its visit's id where a tab open has its own", () => {
    const tab = pageTab("page", "https://example.com/", CHAT);
    const state = windowOf([tab]);
    const twice = reopenTab(state, {
      index: 1,
      tab: reopenedTab(tab, "again"),
    });
    expect(twice.tabs.map((each) => each.id)).toEqual(["page", "again"]);
    expect(twice.tabs[1]).toMatchObject({ reopenedFrom: ["page"] });
    expect(twice.tabs[1]).not.toHaveProperty("visitId");
  });
});

describe("tabNamed", () => {
  const file = {
    group: "g",
    href: fileHref("/w/report.html"),
    id: "tab_file",
    kind: "screen",
    visitId: "tab_file_screen",
  } satisfies WindowTab;
  const hosted = {
    drawnIn: { tab: "tab_file" },
    id: "tab_hosted",
    kind: "page",
    openedAt: 1,
    visitId: "tab_guest",
  } satisfies WindowTab;
  const reopened = {
    group: "g",
    id: "tab_new",
    kind: "page",
    openedAt: 1,
    reopenedFrom: ["tab_old"],
  } satisfies WindowTab;

  it.each([
    ["its own id", "tab_file", "tab_file"],
    ["the visit an earlier build named it by", "tab_file_screen", "tab_file"],
    ["the page a file tab draws, as that file tab", "tab_guest", "tab_file"],
    ["the record of that page, as that file tab", "tab_hosted", "tab_file"],
    ["an id an earlier build's reopen took from it", "tab_old", "tab_new"],
  ])("names a tab by %s", (_case, id, named) => {
    expect(tabNamed([hosted, file, reopened], id)?.id).toBe(named);
  });

  it("names no tab by an id none had", () => {
    expect(tabNamed([hosted, file, reopened], "tab_gone")).toBeUndefined();
  });

  // Quick Look's page is drawn in a surface no tab owns.
  it("names no tab by the page Quick Look draws", () => {
    const looked = {
      drawnIn: { surface: "quick-look" },
      id: "tab_looked",
      kind: "page",
      openedAt: 1,
    } satisfies WindowTab;
    expect(tabNamed([looked, file], "tab_looked")).toBeUndefined();
  });
});

describe("newTabHrefIn", () => {
  it("opens a group's project's page where the group is in a project's list, else a new chat", () => {
    const groups = { a: { project: "p1" }, b: { pinned: true as const } };
    expect([
      newTabHrefIn(groups, "a"),
      newTabHrefIn(groups, "b"),
      newTabHrefIn(undefined, "c"),
    ]).toMatchInlineSnapshot(`
      [
        "/chats?project=p1",
        "/chats",
        "/chats",
      ]
    `);
  });
});

describe("projectsGroupUpkeep", () => {
  const marked = (state: WindowTabs, ...groups: string[]): WindowTabs => ({
    ...state,
    groups: Object.fromEntries(
      groups.map((group) => [group, { showsOnly: "projects" as const }]),
    ),
  });
  const ids = (result: ReturnType<typeof projectsGroupUpkeep>) => ({
    ...result,
    strays: result.strays.map((tab) => tab.id),
  });

  it("sends every tab but its first Projects page to a group of its own", () => {
    const state = marked(
      windowOf([
        screenTab("p", "/projects", "g"),
        screenTab("n", "/chats", "g"),
        pageTab("w", "https://example.com", "g"),
        screenTab("q", "/projects", "g"),
      ]),
      "g",
    );
    expect(ids(projectsGroupUpkeep(state, ["g"]))).toEqual({
      group: "g",
      lets: [],
      strays: ["n", "w", "q"],
    });
  });

  it("lets go of every Projects group after the first, and one left with no Projects page", () => {
    const state = marked(
      windowOf([
        screenTab("p", "/projects", "g"),
        screenTab("q", "/projects", "h"),
      ]),
      "g",
      "h",
    );
    expect(ids(projectsGroupUpkeep(state, ["g", "h"]))).toEqual({
      group: "g",
      lets: ["h"],
      strays: [],
    });
    const walked = marked(windowOf([screenTab("p", "/files", "g")]), "g");
    expect(ids(projectsGroupUpkeep(walked, ["g"]))).toEqual({
      group: undefined,
      lets: ["g"],
      strays: [],
    });
  });

  it("leaves a group the window does not list", () => {
    const state = marked(
      windowOf([
        screenTab("p", "/projects", "g"),
        screenTab("n", "/chats", "g"),
      ]),
      "g",
    );
    expect(ids(projectsGroupUpkeep(state, []))).toEqual({
      group: undefined,
      lets: [],
      strays: [],
    });
  });
});

describe("which group a link naming one joins", () => {
  const tabs: WindowTabs = { activeByGroup: {}, tabs: [] };
  const linked = withGroupOwn(tabs, "g", {
    name: "New tab row",
    namedByLink: true,
  });

  it("joins a group a link named, whatever the name's case", () => {
    expect(linkJoins(linked.groups?.g, "new tab row")).toBe(true);
  });

  it.each([
    [
      "the person or an agent named",
      withGroupOwn(tabs, "g", { name: "New tab row" }),
    ],
    [
      "a link named and the person renamed",
      withGroupOwn(linked, "g", { name: "New tab row" }),
    ],
    [
      "Getting started named for a draft",
      withGroupOwn(tabs, "g", { name: "New tab row", namedForDraft: "d" }),
    ],
  ])("passes over a group %s", (_label, state) => {
    expect(linkJoins(state.groups?.g, "New tab row")).toBe(false);
  });

  it("keeps a link's name through a change to something else", () => {
    const pinned = withGroupOwn(linked, "g", { pinned: true });
    expect(linkJoins(pinned.groups?.g, "New tab row")).toBe(true);
  });
});

describe("the group links from outside open in", () => {
  const chat = "/chats/2026-10-01-roofer";
  const state: WindowTabs = {
    activeByGroup: {},
    groups: {
      chat: { forOutsideLinks: true, shownAt: 3 },
      earlier: { forOutsideLinks: true, shownAt: 1 },
      garden: { forOutsideLinks: true, project: "prj_garden", shownAt: 9 },
      last: { forOutsideLinks: true, shownAt: 2 },
      other: { shownAt: 9 },
    },
    tabs: [{ group: "chat", href: chat, id: "c", kind: "screen" }],
  };
  const groupFor = (
    ask: Parameters<typeof outsideLinksGroupIn>[2],
    from = state,
  ) => outsideLinksGroupIn(from, Object.keys(from.groups ?? {}), ask);

  it("is the one that came up last in the link's project", () => {
    expect(groupFor({ isWebPage: false, project: undefined })).toBe("chat");
    expect(groupFor({ isWebPage: false, project: "prj_garden" })).toBe(
      "garden",
    );
    expect(groupFor({ isWebPage: false, project: "prj_none" })).toBe(undefined);
  });

  it("is never one with a chat in it for a web page", () => {
    expect(groupFor({ isWebPage: true, project: undefined })).toBe("last");
  });

  it("is no longer one the person renamed", () => {
    const renamed = withGroupOwn(state, "garden", { name: "Garden" });
    expect(groupFor({ isWebPage: false, project: "prj_garden" }, renamed)).toBe(
      undefined,
    );
  });
});
