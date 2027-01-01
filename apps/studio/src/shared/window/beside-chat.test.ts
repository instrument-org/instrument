import { BROWSER_HREF, type WindowTab } from "./window-tab";
import { fileHref, folderHref } from "@/shared/computer-href";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  agentPlacementOf,
  type BesideAsk,
  type ChatGesture,
  CLICK_PLACES,
  comesUpOverWorkedIn,
  isFollowedTo,
  handOverBesideChat,
  newTabHrefOn,
  openBesideChat,
  pageTypeOf,
  chatPickMakesGroup,
  panelPickBeside,
  pickKeepsTab,
  previousOpenedIn,
  sideAcrossFromChat,
  sideAcrossFromChatUp,
} from "./beside-chat";
import { backToOpenerOf, groupLayoutOf, type WindowTabs } from "./tab-model";
import { chatHref, newChatHref } from "./window-href";
import { taskHref } from "@/client/components/window/tab-location";

const CHAT = ChatIdSchema.parse("2026-11-14-renewals");
const G = "group:one";

const chatTab: WindowTab = {
  group: G,
  href: chatHref(CHAT),
  id: "chat",
  kind: "screen",
};
const page = (id: string, side?: 1, openedBy?: typeof CHAT): WindowTab => ({
  group: G,
  id,
  kind: "page",
  openedAt: 0,
  url: `https://${id}.example/`,
  ...(side === undefined ? {} : { side }),
  ...(openedBy === undefined ? {} : { openedBy }),
});
const newTab = (id: string, side?: 1, draft?: string): WindowTab => ({
  group: G,
  href: newChatHref(draft),
  id,
  kind: "screen",
  ...(side === undefined ? {} : { side }),
});
const screenAt = (href: string): WindowTab => ({
  group: G,
  href,
  id: "screen",
  kind: "screen",
});
const onRight = (tab: WindowTab): WindowTab => ({ ...tab, side: 1 });

/** A group of the tabs given, the keyboard on the tab named, the other side's up named too. */
function windowOf(
  tabs: WindowTab[],
  keyboard: string,
  beside?: string,
): WindowTabs {
  return {
    activeByGroup: { [G]: keyboard },
    ...(beside === undefined ? {} : { besideByGroup: { [G]: beside } }),
    tabs,
  };
}

const PERSON: BesideAsk = { chatTab: "chat", gesture: "click" };
const AGENT: BesideAsk = { chatTab: "chat", agent: "work" };
const SHOWN: BesideAsk = { chatTab: "chat", agent: "show" };
const CMD_CLICK: BesideAsk = { chatTab: "chat", gesture: "background" };

describe("where an agent's open from its chat lands", () => {
  it.each<[string, WindowTabs, BesideAsk, unknown]>([
    [
      "A: alone, a page it shows makes the right side, in front",
      windowOf([chatTab], "chat"),
      SHOWN,
      { after: undefined, front: true, kind: "insert", side: 1 },
    ],
    [
      "A: alone, an agent's page waits behind the chat on its side",
      windowOf([chatTab], "chat"),
      AGENT,
      { after: "chat", front: false, kind: "insert", side: 0 },
    ],
    [
      "A: alone, an agent's next page waits right after its last",
      windowOf([chatTab, page("notes"), page("mine", undefined, CHAT)], "chat"),
      { ...AGENT, previous: "mine" },
      { after: "mine", front: false, kind: "insert", side: 0 },
    ],
    [
      "A: alone, what it shows behind when asked waits behind the chat on its side",
      windowOf([chatTab], "chat"),
      { ...SHOWN, agent: "behind" },
      { after: "chat", front: false, kind: "insert", side: 0 },
    ],
    [
      "A: alone with other tabs on its side, a page it shows still makes the right side",
      windowOf([chatTab, page("notes")], "chat"),
      SHOWN,
      { after: undefined, front: true, kind: "insert", side: 1 },
    ],
    [
      "A: with a page up over the chat, what it shows opens nowhere",
      windowOf([chatTab, page("notes")], "notes"),
      SHOWN,
      { kind: "none" },
    ],
    [
      "A: with a page up over the chat, behind when asked",
      windowOf([chatTab, page("notes")], "notes"),
      { ...SHOWN, agent: "behind" },
      { after: "chat", front: false, kind: "insert", side: 0 },
    ],
    [
      "A: with a page up over the chat, over it when asked",
      windowOf([chatTab, page("notes")], "notes"),
      { ...SHOWN, agent: "front" },
      { after: "notes", front: true, kind: "insert", side: 0 },
    ],
    [
      "A: with a page up over the chat of a group not on screen, over it",
      windowOf([chatTab, page("notes")], "notes"),
      { ...SHOWN, isOnScreen: false },
      { after: "notes", front: true, kind: "insert", side: 0 },
    ],
    [
      "A: with a page up over the chat of a group not on screen, a page it opens to work in waits behind the chat",
      windowOf([chatTab, page("notes")], "notes"),
      { ...AGENT, isOnScreen: false },
      { after: "chat", front: false, kind: "insert", side: 0 },
    ],
    [
      "A: with a page up over the chat, a file handed over opens nowhere",
      windowOf([chatTab, page("notes")], "notes"),
      { ...SHOWN, agent: "handOver" },
      { kind: "none" },
    ],
    [
      "A: with a page up over the chat of a group not on screen, a file handed over comes up over it",
      windowOf([chatTab, page("notes")], "notes"),
      { ...SHOWN, agent: "handOver", isOnScreen: false },
      { after: "notes", front: true, kind: "insert", side: 0 },
    ],
    [
      "A: with its own page up over the chat, a file handed over comes up over it",
      windowOf([chatTab, page("mine", undefined, CHAT)], "mine"),
      { ...SHOWN, agent: "handOver" },
      { after: "mine", front: true, kind: "insert", side: 0 },
    ],
    [
      "A: an unwritten New Tab on the right is replaced",
      windowOf([chatTab, newTab("blank", 1)], "chat", "blank"),
      AGENT,
      { kind: "replace", tab: "blank" },
    ],
    [
      "A: an unwritten New Tab with the keyboard is replaced all the same",
      windowOf([chatTab, newTab("blank", 1)], "blank", "chat"),
      SHOWN,
      { kind: "replace", tab: "blank" },
    ],
    [
      "B: a New Tab with words in it is in use",
      windowOf([chatTab, newTab("draft", 1, "d1")], "chat", "draft"),
      SHOWN,
      { after: "draft", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: a right side in use takes it last, in front",
      windowOf([chatTab, page("a", 1), page("b", 1)], "chat", "a"),
      SHOWN,
      { after: "b", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: an agent's page waits behind the person's tab up there",
      windowOf([chatTab, page("a", 1)], "chat", "a"),
      AGENT,
      { after: "a", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: an agent's page comes up over its own page up there",
      windowOf([chatTab, page("a", 1), page("mine", 1, CHAT)], "chat", "mine"),
      AGENT,
      { after: "mine", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: an agent's page waits behind a page it showed up there",
      windowOf(
        [
          chatTab,
          page("a", 1),
          { ...page("report", 1, CHAT), shownToPerson: true },
        ],
        "chat",
        "report",
      ),
      AGENT,
      { after: "report", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: an agent's page waits behind a file it showed up there",
      windowOf(
        [
          chatTab,
          {
            ...screenAt(fileHref("/Users/mac-user/report.md")),
            openedBy: CHAT,
            side: 1,
          },
        ],
        "chat",
        "screen",
      ),
      AGENT,
      { after: "screen", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: what it shows still comes up over a page it showed up there",
      windowOf(
        [chatTab, { ...page("report", 1, CHAT), shownToPerson: true }],
        "chat",
        "report",
      ),
      SHOWN,
      { after: "report", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: another chat's page up there is not its own",
      windowOf(
        [chatTab, page("theirs", 1, ChatIdSchema.parse("2026-11-14-other"))],
        "chat",
        "theirs",
      ),
      AGENT,
      { after: "theirs", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: with the keyboard on its own page up there, behind",
      windowOf([chatTab, page("mine", 1, CHAT)], "mine", "chat"),
      AGENT,
      { after: "mine", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: with the keyboard in the right side, what it shows opens nowhere",
      windowOf([chatTab, page("a", 1), page("b", 1)], "b", "chat"),
      SHOWN,
      { kind: "none" },
    ],
    [
      "B: with the keyboard in the right side, behind when asked",
      windowOf([chatTab, page("a", 1), page("b", 1)], "b", "chat"),
      { ...SHOWN, agent: "behind" },
      { after: "b", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: with the keyboard in the right side, in front when asked",
      windowOf([chatTab, page("a", 1), page("b", 1)], "b", "chat"),
      { ...SHOWN, agent: "front" },
      { after: "b", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: with the keyboard in the right side of a group not on screen, in front",
      windowOf([chatTab, page("a", 1), page("b", 1)], "b", "chat"),
      { ...SHOWN, isOnScreen: false },
      { after: "b", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: with the keyboard in the right side of a group not on screen, a page it opens to work in waits behind",
      windowOf([chatTab, page("mine", 1, CHAT)], "mine", "chat"),
      { ...AGENT, isOnScreen: false },
      { after: "mine", front: false, kind: "insert", side: 1 },
    ],
    [
      "B: a file handed over comes up over the person's tab up there in a group not on screen",
      windowOf([chatTab, page("a", 1)], "chat", "a"),
      { ...SHOWN, agent: "handOver", isOnScreen: false },
      { after: "a", front: true, kind: "insert", side: 1 },
    ],
    [
      "B: with the keyboard in the right side, what it shows after its last page opens nowhere",
      windowOf([chatTab, page("mine", 1, CHAT), page("b", 1)], "b", "chat"),
      { ...SHOWN, previous: "mine" },
      { kind: "none" },
    ],
    [
      "B: a New Tab beside another tab on the right is in use",
      windowOf([chatTab, page("a", 1), newTab("blank", 1)], "chat", "a"),
      SHOWN,
      { after: "blank", front: true, kind: "insert", side: 1 },
    ],
    [
      "C: chat on the right, a page it shows goes last on the left, in front",
      windowOf([page("a"), onRight(chatTab), page("b", 1)], "chat", "a"),
      SHOWN,
      { after: "a", front: true, kind: "insert", side: 0 },
    ],
    [
      "C: with the keyboard on the left, what it shows opens nowhere",
      windowOf([page("a"), onRight(chatTab)], "a", "chat"),
      SHOWN,
      { kind: "none" },
    ],
    [
      "C: with the keyboard on the left, a page it opens to work in waits behind",
      windowOf([page("a"), onRight(chatTab)], "a", "chat"),
      AGENT,
      { after: "a", front: false, kind: "insert", side: 0 },
    ],
    [
      "C: an agent's page waits behind the person's tab on the left",
      windowOf([page("a"), onRight(chatTab)], "chat", "a"),
      AGENT,
      { after: "a", front: false, kind: "insert", side: 0 },
    ],
    [
      "C: an unwritten New Tab that is all the left has is replaced",
      windowOf([newTab("blank"), onRight(chatTab)], "chat", "blank"),
      AGENT,
      { kind: "replace", tab: "blank" },
    ],
    [
      "the agent's next page goes after its last, on the right, behind the person's tab",
      windowOf(
        [chatTab, page("a", 1), page("mine", 1, CHAT), page("z", 1)],
        "chat",
        "a",
      ),
      { ...AGENT, previous: "mine" },
      { after: "mine", front: false, kind: "insert", side: 1 },
    ],
    [
      "the agent's next page comes up over its last when that is up",
      windowOf(
        [chatTab, page("a", 1), page("mine", 1, CHAT), page("z", 1)],
        "chat",
        "mine",
      ),
      { ...AGENT, previous: "mine" },
      { after: "mine", front: true, kind: "insert", side: 1 },
    ],
    [
      "the agent's next page goes after its last, across from a chat on the right",
      windowOf(
        [page("mine", undefined, CHAT), page("a"), onRight(chatTab)],
        "chat",
        "a",
      ),
      { ...AGENT, previous: "mine" },
      { after: "mine", front: false, kind: "insert", side: 0 },
    ],
    [
      "the agent's last page after a chat on the right, on its side, never takes the next",
      windowOf([page("a"), onRight(chatTab), page("mine", 1)], "chat", "a"),
      { ...AGENT, previous: "mine" },
      { after: "a", front: false, kind: "insert", side: 0 },
    ],
    [
      "the agent's last page before a chat on the right, on its side, never takes the next",
      windowOf([page("a"), page("mine", 1), onRight(chatTab)], "chat", "a"),
      { ...AGENT, previous: "mine" },
      { after: "a", front: false, kind: "insert", side: 0 },
    ],
    [
      "an agent's last page that closed leaves the rule as it is",
      windowOf([chatTab], "chat"),
      { ...AGENT, previous: "gone" },
      { after: "chat", front: false, kind: "insert", side: 0 },
    ],
  ])("%s", (_label, state, ask, expected) => {
    expect(agentPlacementOf(groupLayoutOf(state, G), ask)).toEqual(expected);
  });
});

describe("whether a tab an agent brings up comes up over the tab the person is working in", () => {
  it.each<[string, WindowTabs, string, string | undefined, boolean]>([
    [
      "behind the tab with the keyboard: over it",
      windowOf([chatTab, page("a", 1), page("b", 1)], "a", "chat"),
      "b",
      "chat",
      true,
    ],
    [
      "behind a tab on the side without the keyboard: not",
      windowOf([chatTab, page("a", 1), page("b", 1)], "chat", "a"),
      "b",
      "chat",
      false,
    ],
    [
      "up already on the side with the keyboard: not",
      windowOf([chatTab, page("a", 1), page("b", 1)], "a", "chat"),
      "a",
      "chat",
      false,
    ],
    [
      "behind its chat alone, moved to a side made for it: not",
      windowOf([chatTab, page("mine")], "chat"),
      "mine",
      "chat",
      false,
    ],
    [
      "behind its chat, moved across to the side with the keyboard: over the tab there",
      windowOf([chatTab, page("mine"), page("a", 1)], "a", "chat"),
      "mine",
      "chat",
      true,
    ],
    [
      "behind a chat with the keyboard that it is not moved across from: over the chat",
      windowOf([chatTab, page("mine"), page("a", 1)], "chat", "a"),
      "mine",
      undefined,
      true,
    ],
    [
      "in one side, behind a page with the keyboard: over it",
      windowOf([chatTab, page("a"), page("b")], "a"),
      "b",
      "chat",
      true,
    ],
  ])("%s", (_label, state, tab, chat, expected) => {
    expect(
      comesUpOverWorkedIn(
        groupLayoutOf(state, G),
        tab,
        chat === undefined ? {} : { chatTab: chat },
      ),
    ).toBe(expected);
  });
});

describe("the side a tab comes up on beside its chat", () => {
  it.each<[string, WindowTabs, string, 0 | 1 | undefined]>([
    [
      "behind a chat alone: a side made for it",
      windowOf([chatTab, page("mine", undefined, CHAT)], "chat"),
      "mine",
      1,
    ],
    [
      "behind a chat on the right: the left",
      windowOf([page("a"), onRight(chatTab), page("mine", 1)], "chat", "a"),
      "mine",
      0,
    ],
    [
      "up over the chat already: where it is",
      windowOf([chatTab, page("mine", undefined, CHAT)], "mine"),
      "mine",
      undefined,
    ],
    [
      "across from the chat already: where it is",
      windowOf([chatTab, page("a", 1), page("mine", 1)], "chat", "a"),
      "mine",
      undefined,
    ],
    [
      "the chat itself: where it is",
      windowOf([chatTab], "chat"),
      "chat",
      undefined,
    ],
  ])("%s", (_label, state, tab, expected) => {
    expect(sideAcrossFromChat(groupLayoutOf(state, G), "chat", tab)).toBe(
      expected,
    );
  });
});

// A sign-in card's Show page brings up the tab the agent opened behind the
// chat to look, which must not cover the chat.
describe("the side a tab the person brings up goes to", () => {
  it.each<[string, WindowTabs, 0 | 1 | undefined]>([
    [
      "behind a chat alone: a side made for it",
      windowOf([chatTab, page("mine", undefined, CHAT)], "chat"),
      1,
    ],
    [
      "behind another page: where it is",
      windowOf([page("a"), chatTab, page("mine")], "a"),
      undefined,
    ],
  ])("%s", (_label, state, expected) => {
    expect(sideAcrossFromChatUp(groupLayoutOf(state, G), "mine")).toBe(
      expected,
    );
  });
});

describe("opening beside a chat", () => {
  const opened = page("opened");
  const agentOpened = page("opened", undefined, CHAT);

  it("makes the right side of a chat alone, the keyboard going with a click", () => {
    const { front, state } = openBesideChat(
      windowOf([chatTab], "chat"),
      opened,
      PERSON,
    );
    const layout = groupLayoutOf(state, G);
    expect(front).toBe(true);
    expect(layout.focused).toBe(1);
    expect(layout.sides.map((side) => side.tabs.map((tab) => tab.id))).toEqual([
      ["chat"],
      ["opened"],
    ]);
  });

  it("takes an unwritten New Tab's place, leaving nothing to go back to", () => {
    const { front, state } = openBesideChat(
      windowOf([chatTab, newTab("blank", 1)], "chat", "blank"),
      opened,
      AGENT,
    );
    const right = groupLayoutOf(state, G).sides[1];
    expect(front).toBe(true);
    expect(right?.up).toBe("opened");
    expect(right?.tabs).toHaveLength(1);
    expect(right?.tabs[0]?.past).toBeUndefined();
  });

  it("takes the browser start's place across from it, Back returning to the chat", () => {
    const start = { ...screenAt(BROWSER_HREF), id: "start", side: 1 as const };
    const { state } = openBesideChat(
      windowOf([chatTab, start], "chat", "start"),
      opened,
      PERSON,
    );
    const right = groupLayoutOf(state, G).sides[1];
    expect(right?.tabs.map((tab) => tab.id)).toEqual(["opened"]);
    expect(backToOpenerOf(state, "opened")?.id).toBe("chat");
  });

  it("opens no tab for what an agent shows where the person is working", () => {
    const before = windowOf([chatTab, page("a", 1)], "a", "chat");
    const { front, id, state } = openBesideChat(before, agentOpened, SHOWN);
    expect({ front, id }).toEqual({ front: false, id: undefined });
    expect(state).toBe(before);
  });

  it("leaves what the person has up on the left up when an agent's page waits behind", () => {
    const { front, state } = openBesideChat(
      windowOf([page("a"), onRight(chatTab)], "chat", "a"),
      agentOpened,
      AGENT,
    );
    const layout = groupLayoutOf(state, G);
    expect(front).toBe(false);
    expect(layout.sides[0]?.up).toBe("a");
    expect(layout.sides[0]?.tabs.map((tab) => tab.id)).toEqual(["a", "opened"]);
    expect(layout.sides[1]?.up).toBe("chat");
  });

  it("brings a click up across from a chat on the right, the chat staying up", () => {
    const { state } = openBesideChat(
      windowOf([page("a"), onRight(chatTab)], "chat", "a"),
      opened,
      PERSON,
    );
    const layout = groupLayoutOf(state, G);
    expect(layout.sides[0]?.up).toBe("opened");
    expect(layout.sides[1]?.up).toBe("chat");
    expect(layout.focused).toBe(0);
  });

  it("takes the keyboard to the right with what a click brings up there", () => {
    const { state } = openBesideChat(
      windowOf([chatTab, page("a", 1)], "chat", "a"),
      opened,
      PERSON,
    );
    const layout = groupLayoutOf(state, G);
    expect(layout.focused).toBe(1);
    expect(layout.sides[0]?.up).toBe("chat");
    expect(layout.sides[1]?.up).toBe("opened");
  });

  it.each([
    ["an agent's page", agentOpened, AGENT],
    ["an agent's page it shows", agentOpened, SHOWN],
    ["a Cmd-click", opened, CMD_CLICK],
  ])("leaves the keyboard in the chat for %s", (_label, tab, ask) => {
    const { state } = openBesideChat(
      windowOf([chatTab, page("a", 1)], "chat", "a"),
      tab,
      ask,
    );
    expect(groupLayoutOf(state, G).focused).toBe(0);
  });

  it("does nothing for a chat's tab no group has", () => {
    const state = windowOf([chatTab], "chat");
    expect(
      openBesideChat(state, opened, { ...PERSON, chatTab: "gone" }).state,
    ).toBe(state);
  });

  it("finds the agent's last page in the group", () => {
    const state = windowOf(
      [chatTab, page("a", 1, CHAT), page("b", 1), page("c", 1, CHAT)],
      "chat",
    );
    expect(previousOpenedIn(state, G, CHAT)).toBe("c");
  });
});

describe("a file opened from a folder", () => {
  const folderTab: WindowTab = {
    group: G,
    href: folderHref("/Users/sam/Documents"),
    id: "folder",
    kind: "screen",
  };
  const report: WindowTab = {
    group: G,
    href: fileHref("/Users/sam/Documents/report.pdf"),
    id: "report",
    kind: "screen",
  };
  const fromFolder: BesideAsk = { chatTab: "folder", gesture: "click" };
  const tabsBySide = (state: WindowTabs) =>
    groupLayoutOf(state, G).sides.map((side) => side.tabs.map((tab) => tab.id));

  it("makes the right side of a folder alone, the keyboard going with it", () => {
    const { state } = openBesideChat(
      windowOf([folderTab], "folder"),
      report,
      fromFolder,
    );
    expect(tabsBySide(state)).toEqual([["folder"], ["report"]]);
    expect(groupLayoutOf(state, G).focused).toBe(1);
  });

  it("goes across to the right from a folder on the left", () => {
    const { state } = openBesideChat(
      windowOf([folderTab, page("a", 1)], "folder", "a"),
      report,
      fromFolder,
    );
    expect(tabsBySide(state)).toEqual([["folder"], ["a", "report"]]);
    expect(groupLayoutOf(state, G).sides[1]?.up).toBe("report");
  });

  it("stays on the right, right after a folder there, leaving the chat on the left in view", () => {
    const { front, state } = openBesideChat(
      windowOf([chatTab, onRight(folderTab), page("a", 1)], "folder", "chat"),
      report,
      fromFolder,
    );
    const layout = groupLayoutOf(state, G);
    expect(front).toBe(true);
    expect(tabsBySide(state)).toEqual([["chat"], ["folder", "report", "a"]]);
    expect(layout.sides[0]?.up).toBe("chat");
    expect(layout.sides[1]?.up).toBe("report");
    expect(layout.focused).toBe(1);
  });

  it("brings up the tab on the right already showing the file, from a folder there", () => {
    const { id, state } = openBesideChat(
      windowOf(
        [chatTab, onRight(folderTab), { ...onRight(report), id: "shown" }],
        "folder",
        "chat",
      ),
      report,
      fromFolder,
    );
    expect(id).toBe("shown");
    expect(tabsBySide(state)).toEqual([["chat"], ["folder", "shown"]]);
  });

  it("waits behind the folder on the right for a Cmd-click", () => {
    const { front, state } = openBesideChat(
      windowOf([chatTab, onRight(folderTab)], "folder", "chat"),
      report,
      { ...fromFolder, gesture: "background" },
    );
    expect(front).toBe(false);
    expect(tabsBySide(state)).toEqual([["chat"], ["folder", "report"]]);
    expect(groupLayoutOf(state, G).sides[1]?.up).toBe("folder");
  });
});

describe("something opened from History beside a chat", () => {
  const history = screenAt("/activity");
  const fromHistory: BesideAsk = { chatTab: history.id, gesture: "click" };
  const tabsBySide = (state: WindowTabs) =>
    groupLayoutOf(state, G).sides.map((side) =>
      side.tabs.map((tab) => `${tab.id}${tab.id === side.up ? "*" : ""}`),
    );
  const besideChat = windowOf([chatTab, onRight(history)], history.id, "chat");

  it("opens on History's side, leaving the chat in view", () => {
    const { state } = openBesideChat(besideChat, page("doc"), fromHistory);
    expect(tabsBySide(state)).toEqual([["chat*"], [history.id, "doc*"]]);
  });

  it("takes the place of the chat History opened there itself", () => {
    const { state } = openBesideChat(besideChat, page("doc"), {
      ...fromHistory,
      replaces: "chat",
    });
    expect(tabsBySide(state)).toEqual([["doc*"], [`${history.id}*`]]);
  });
});

const OTHER_CHAT = ChatIdSchema.parse("2026-11-15-pricing");
const NOTES = "/Users/mac-user/notes.md";

/** What the person opens, by kind, under the id `opened`. */
const TARGETS = {
  chat: { ...screenAt(chatHref(OTHER_CHAT)), id: "opened" },
  file: { ...screenAt(fileHref(NOTES)), id: "opened" },
  website: page("opened"),
} satisfies Record<string, WindowTab>;

/** Where the chat sits: the only side (with another tab), the left of two, the right of two. */
const POSITIONS = {
  alone: windowOf([chatTab, page("x")], "chat"),
  left: windowOf([chatTab, page("a", 1)], "chat", "a"),
  right: windowOf([page("a"), onRight(chatTab)], "chat", "a"),
} satisfies Record<string, WindowTabs>;

/**
 * Where an open landed, as a line: its side, whether it is up there, the
 * side with the keyboard and the tab it went right after.
 */
function landingOf(state: WindowTabs, id: string): string {
  const layout = groupLayoutOf(state, G);
  const at = layout.sides.findIndex((side) =>
    side.tabs.some((tab) => tab.id === id),
  );
  const side = layout.sides[at];
  const index = side?.tabs.findIndex((tab) => tab.id === id) ?? -1;
  const letter = (n: number) => (n === 0 ? "L" : "R");
  return [
    letter(at),
    side?.up === id ? "up" : "behind",
    `keyboard ${letter(layout.focused)}`,
    `after ${side?.tabs[index - 1]?.id ?? "-"}`,
  ].join(", ");
}

/**
 * The one rule for what the person opens in a chat: across from the chat,
 * right after the tab up there, in front unless asked to wait; a chat alone
 * keeps what waits behind on its own side.
 */
const EXPECTED: Record<ChatGesture, Record<keyof typeof POSITIONS, string>> = {
  background: {
    alone: "L, behind, keyboard L, after chat",
    left: "R, behind, keyboard L, after a",
    right: "L, behind, keyboard R, after a",
  },
  click: {
    alone: "R, up, keyboard R, after -",
    left: "R, up, keyboard R, after a",
    right: "L, up, keyboard L, after a",
  },
  newTab: {
    alone: "R, up, keyboard R, after -",
    left: "R, up, keyboard R, after a",
    right: "L, up, keyboard L, after a",
  },
};

describe("what the person opens in a chat", () => {
  const cases = (["click", "background", "newTab"] as const).flatMap(
    (gesture) =>
      (["alone", "left", "right"] as const).flatMap((position) =>
        (["website", "file", "chat"] as const).map(
          (
            kind,
          ): [ChatGesture, keyof typeof POSITIONS, keyof typeof TARGETS] => [
            gesture,
            position,
            kind,
          ],
        ),
      ),
  );
  it.each(cases)("%s, chat %s, a %s", (gesture, position, kind) => {
    const { front, id, state } = openBesideChat(
      POSITIONS[position],
      TARGETS[kind],
      { chatTab: "chat", gesture },
    );
    expect(id).toBe("opened");
    expect(front).toBe(gesture !== "background");
    expect(landingOf(state, "opened")).toBe(EXPECTED[gesture][position]);
  });

  it("replaces an unwritten New Tab that is all the right side has", () => {
    const { state } = openBesideChat(
      windowOf([chatTab, newTab("blank", 1)], "chat", "chat"),
      page("opened"),
      PERSON,
    );
    expect(groupLayoutOf(state, G).sides[1]?.tabs.map((tab) => tab.id)).toEqual(
      ["opened"],
    );
  });

  // A plain click from a chat on the left brings up the right side's tab
  // already showing the same thing, rather than opening another copy.
  const sameOnRight = (tab: WindowTab) =>
    windowOf(
      [chatTab, page("a", 1), { ...tab, id: "same", side: 1 }],
      "chat",
      "a",
    );
  it.each<[string, WindowTab, WindowTab]>([
    ["the same chat", TARGETS.chat, TARGETS.chat],
    ["the same file", TARGETS.file, TARGETS.file],
    [
      "the same file shown as a page",
      {
        group: G,
        id: "same",
        kind: "page",
        openedAt: 0,
        url: `file://${NOTES}`,
      },
      TARGETS.file,
    ],
    ["a page at the same address", page("opened"), page("opened")],
  ])("brings up %s on a plain click", (_label, there, opening) => {
    const { front, id, state } = openBesideChat(
      sameOnRight(there),
      opening,
      PERSON,
    );
    expect(id).toBe("same");
    expect(front).toBe(true);
    expect(state.tabs.some((tab) => tab.id === "opened")).toBe(false);
    expect(groupLayoutOf(state, G).focused).toBe(1);
  });

  it("opens another tab for a page at another address on the same site", () => {
    const { id } = openBesideChat(
      sameOnRight({
        group: G,
        id: "x",
        kind: "page",
        openedAt: 0,
        url: "https://opened.example/pricing",
      }),
      page("opened"),
      PERSON,
    );
    expect(id).toBe("opened");
  });

  it.each<[string, ChatGesture]>([
    ["a Cmd-click", "background"],
    ["Open in New Tab", "newTab"],
  ])("always opens a new tab for %s", (_label, gesture) => {
    const { id } = openBesideChat(sameOnRight(TARGETS.file), TARGETS.file, {
      chatTab: "chat",
      gesture,
    });
    expect(id).toBe("opened");
  });

  it("brings up the same thing across from a chat on the right", () => {
    const { id } = openBesideChat(
      windowOf(
        [{ ...TARGETS.file, id: "same" }, page("a"), onRight(chatTab)],
        "chat",
        "a",
      ),
      TARGETS.file,
      PERSON,
    );
    expect(id).toBe("same");
  });

  it("never reuses a tab on the chat's own side", () => {
    const { id } = openBesideChat(
      windowOf(
        [page("a"), onRight(chatTab), { ...TARGETS.file, id: "same", side: 1 }],
        "chat",
        "a",
      ),
      TARGETS.file,
      PERSON,
    );
    expect(id).toBe("opened");
  });
});

describe("a draft asked from an app's page", () => {
  const appTab: WindowTab = {
    group: G,
    href: "/apps/gmail",
    id: "app",
    kind: "screen",
  };
  const draft = newTab("draft", undefined, "d1");
  const ASKED: BesideAsk = { chatTab: "app", gesture: "click" };
  const sidesOf = (state: WindowTabs) =>
    groupLayoutOf(state, G).sides.map((side) => ({
      tabs: side.tabs.map((tab) => tab.id),
      up: side.up,
    }));

  it("makes the right side of an app's page alone, with the keyboard", () => {
    const { front, state } = openBesideChat(
      windowOf([appTab], "app"),
      draft,
      ASKED,
    );
    expect(front).toBe(true);
    expect(groupLayoutOf(state, G).focused).toBe(1);
    expect(sidesOf(state)).toEqual([
      { tabs: ["app"], up: "app" },
      { tabs: ["draft"], up: "draft" },
    ]);
  });

  it("opens a tab right after the one up on the right side", () => {
    const { state } = openBesideChat(
      windowOf([appTab, page("a", 1), page("b", 1)], "app", "a"),
      draft,
      ASKED,
    );
    expect(sidesOf(state)).toEqual([
      { tabs: ["app"], up: "app" },
      { tabs: ["a", "draft", "b"], up: "draft" },
    ]);
  });

  it("opens a tab across from an app's page on the right side", () => {
    const { state } = openBesideChat(
      windowOf([page("a"), onRight(appTab)], "app", "a"),
      draft,
      ASKED,
    );
    expect(sidesOf(state)).toEqual([
      { tabs: ["a", "draft"], up: "draft" },
      { tabs: ["app"], up: "app" },
    ]);
  });
});

describe("where a plain click on each surface opens", () => {
  it("is one table over what is clicked on and what it opens", () => {
    const table = Object.entries(CLICK_PLACES).map(
      ([surface, places]) =>
        `${surface} | ${Object.entries(places)
          .map(([opens, place]) => `${opens}: ${place}`)
          .join(", ")}`,
    );
    expect(`\n${table.join("\n")}\n`).toMatchInlineSnapshot(`
      "
      builtIn | chat: here, inApp: here, web: newTab
      chat | chat: across, inApp: across, web: across
      editor | chat: newTab, inApp: newTab, web: newTab
      file | chat: here, inApp: here, web: here
      folder | chat: here, inApp: here, web: here
      list | chat: replaceAcross, inApp: replaceAcross, web: replaceAcross
      newTab | chat: here, inApp: here, web: here
      website | chat: here, inApp: here, web: here
      "
    `);
  });

  it.each<[string, WindowTab, string]>([
    ["a chat", chatTab, "chat"],
    ["a website", page("a"), "website"],
    [
      "a file shown as a page",
      {
        group: G,
        id: "f",
        kind: "page",
        openedAt: 0,
        url: "file:///Users/mac-user/notes.pdf",
      },
      "file",
    ],
    ["a file", screenAt(fileHref("/Users/mac-user/notes.md")), "file"],
    ["a folder", screenAt(folderHref("/Users/mac-user/Downloads")), "folder"],
    ["a new tab", newTab("n"), "newTab"],
    ["a new tab written in", newTab("n", undefined, "draft-1"), "chat"],
    ["the browser's start page", screenAt(BROWSER_HREF), "newTab"],
    ["a built-in page", screenAt("/settings"), "builtIn"],
    ["the Scheduled chats page", screenAt("/scheduled"), "list"],
  ])("reads %s", (_label, tab, type) => {
    expect(pageTypeOf(tab)).toBe(type);
  });
});

describe("a side panel pick", () => {
  const SITE = undefined;
  const FOLDER = folderHref("/Users/mac-user/Downloads");
  it.each<[string, WindowTabs, string | undefined, string | undefined]>([
    [
      "over a chat alone opens across",
      windowOf([chatTab], "chat"),
      SITE,
      "chat",
    ],
    [
      "over a chat in a split opens across",
      windowOf([chatTab, onRight(page("doc", 1))], "chat", "doc"),
      FOLDER,
      "chat",
    ],
    [
      "over a page across from a chat opens in its place",
      windowOf([chatTab, onRight(page("doc", 1))], "doc", "chat"),
      SITE,
      undefined,
    ],
    [
      "of a chat brings up where it is open",
      windowOf([chatTab], "chat"),
      chatHref(CHAT),
      undefined,
    ],
    [
      "over a built-in page opens in its place",
      windowOf([screenAt("/help")], "screen"),
      FOLDER,
      undefined,
    ],
    [
      "over a blank new tab opens in its place",
      windowOf([newTab("n")], "n"),
      SITE,
      undefined,
    ],
    [
      "over a new tab written in opens across",
      windowOf([newTab("n", undefined, "draft-1")], "n"),
      SITE,
      "n",
    ],
    [
      "of a chat over a new tab written in opens across",
      windowOf([newTab("n", undefined, "draft-1")], "n"),
      chatHref(CHAT),
      "n",
    ],
  ])("%s", (_label, state, href, beside) => {
    expect(panelPickBeside(groupLayoutOf(state, G), href)).toBe(beside);
  });
});

describe("a pick over a tab", () => {
  it.each<[string, WindowTab, "chat" | "web", boolean]>([
    ["of a site over a chat keeps the chat", chatTab, "web", true],
    ["of a chat over a chat takes its place", chatTab, "chat", false],
    [
      "of a site over a blank new tab stays in place",
      newTab("n"),
      "web",
      false,
    ],
    [
      "of a chat over a new tab written in keeps what was written",
      newTab("n", undefined, "draft-1"),
      "chat",
      true,
    ],
    [
      "of a site over a task keeps the task",
      screenAt(taskHref(StoreId.newSessionId(), CHAT)),
      "web",
      true,
    ],
  ])("%s", (_label, tab, opens, keeps) => {
    expect(pickKeepsTab(tab, opens)).toBe(keeps);
  });
});

describe("a ⌘K pick of a chat open in no tab group", () => {
  it.each<[string, undefined | WindowTab, boolean]>([
    ["over a chat makes a tab group", chatTab, true],
    ["over a blank new tab takes its place", newTab("n"), false],
    [
      "over a new tab written in goes across",
      newTab("n", undefined, "draft-1"),
      false,
    ],
    ["with no tab up opens where the window puts it", undefined, false],
  ])("%s", (_label, tab, makesGroup) => {
    expect(chatPickMakesGroup(tab)).toBe(makesGroup);
  });
});

describe("a file a reply handed over, opened as the turn ends", () => {
  const REPORT = fileHref("/Users/mac-user/report.html");
  const hand = (state: WindowTabs, isOnScreen = true) =>
    handOverBesideChat(state, {
      chatTab: "chat",
      href: REPORT,
      id: "handed",
      isOnScreen,
      openedBy: CHAT,
    });

  it("opens a tab of the agent's own beside the chat, in front", () => {
    const opened = hand(windowOf([chatTab], "chat"));
    expect(opened).toMatchObject({ front: true, id: "handed", isNew: true });
    expect(opened.state.tabs.find((tab) => tab.id === "handed")).toMatchObject({
      href: REPORT,
      openedBy: CHAT,
      side: 1,
    });
  });

  it.each<[string, WindowTab]>([
    ["a file tab", onRight({ ...screenAt(REPORT), id: "mine" })],
    [
      "the page the file's tab became",
      {
        group: G,
        id: "mine",
        kind: "page",
        openedAt: 0,
        side: 1,
        url: "file:///Users/mac-user/report.html",
      },
    ],
  ])(
    "brings up %s already showing it over the agent's own page, opening none and leaving it the person's",
    (_label, mine) => {
      const state = windowOf(
        [chatTab, mine, page("own", 1, CHAT)],
        "chat",
        "own",
      );
      const opened = hand(state);
      expect(opened).toMatchObject({ id: "mine", isNew: false });
      expect(opened.state.tabs).toHaveLength(3);
      expect(
        opened.state.tabs.find((tab) => tab.id === "mine")?.openedBy,
      ).toBeUndefined();
      expect(groupLayoutOf(opened.state, G).sides[1]?.up).toBe("mine");
    },
  );

  it.each<[string, WindowTab]>([
    ["file tab", { ...screenAt(REPORT), id: "mine", openedBy: CHAT }],
    [
      "page",
      {
        group: G,
        id: "mine",
        kind: "page",
        openedAt: 0,
        openedBy: CHAT,
        url: "file:///Users/mac-user/report.html",
      },
    ],
  ])(
    "brings the agent's own %s waiting behind a chat alone across, up beside it, the keyboard staying in the chat",
    (_label, mine) => {
      const opened = hand(windowOf([chatTab, mine], "chat"));
      expect(opened).toMatchObject({ front: true, id: "mine", isNew: false });
      expect(opened.state.tabs).toHaveLength(2);
      expect(groupLayoutOf(opened.state, G)).toMatchObject({
        focused: 0,
        sides: [{ up: "chat" }, { up: "mine" }],
      });
    },
  );

  it("leaves a tab of the person's behind a chat alone where it is", () => {
    const theirs: WindowTab = { ...screenAt(REPORT), id: "theirs" };
    const state = windowOf([chatTab, theirs], "chat");
    expect(hand(state)).toEqual({
      front: false,
      id: undefined,
      isNew: false,
      state,
    });
  });

  it("opens beside the chat when only another group shows it", () => {
    const elsewhere: WindowTab = {
      ...screenAt(REPORT),
      group: "group:two",
      id: "elsewhere",
    };
    const opened = hand(windowOf([chatTab, elsewhere], "chat"));
    expect(opened).toMatchObject({ id: "handed", isNew: true });
  });

  it("opens in front over the agent's own page across from the chat", () => {
    const opened = hand(
      windowOf([chatTab, page("own", 1, CHAT)], "chat", "own"),
    );
    expect(opened).toMatchObject({ front: true, id: "handed", isNew: true });
  });

  it("takes the place of an unwritten New Tab that is all the other side has", () => {
    const opened = hand(
      windowOf([chatTab, newTab("blank", 1)], "chat", "blank"),
    );
    expect(opened.isNew).toBe(true);
    expect(groupLayoutOf(opened.state, G).sides[1]?.tabs).toMatchObject([
      { href: REPORT },
    ]);
  });

  it("opens no tab over a tab the person opened", () => {
    const state = windowOf([chatTab, onRight(page("other"))], "chat", "other");
    expect(hand(state)).toEqual({
      front: false,
      id: undefined,
      isNew: false,
      state,
    });
  });

  it("opens in front over a tab the person opened in a group no window has on screen, the keyboard staying in the chat", () => {
    const opened = hand(
      windowOf([chatTab, onRight(page("other"))], "chat", "other"),
      false,
    );
    expect(opened).toMatchObject({ front: true, id: "handed", isNew: true });
    expect(groupLayoutOf(opened.state, G)).toMatchObject({
      focused: 0,
      sides: [{ up: "chat" }, { up: "handed" }],
    });
  });

  it("leaves a tab already showing it behind a tab the person opened", () => {
    const mine = onRight({ ...screenAt(REPORT), id: "mine" });
    const state = windowOf(
      [chatTab, mine, onRight(page("other"))],
      "chat",
      "other",
    );
    expect(hand(state)).toEqual({
      front: false,
      id: undefined,
      isNew: false,
      state,
    });
  });

  it("brings up a tab already showing it over a tab the person opened in a group no window has on screen", () => {
    const mine = onRight({ ...screenAt(REPORT), id: "mine" });
    const opened = hand(
      windowOf([chatTab, mine, onRight(page("other"))], "chat", "other"),
      false,
    );
    expect(opened).toMatchObject({ front: true, id: "mine", isNew: false });
    expect(groupLayoutOf(opened.state, G).sides[1]?.up).toBe("mine");
  });

  it("answers the tab already up showing it", () => {
    const mine = onRight({ ...screenAt(REPORT), id: "mine" });
    const state = windowOf([chatTab, mine], "chat", "mine");
    expect(hand(state)).toMatchObject({
      front: true,
      id: "mine",
      isNew: false,
    });
  });
});

describe("what a new tab opens at", () => {
  const NEW_CHAT = newChatHref();
  it.each<[string, WindowTabs, 0 | 1, string]>([
    [
      "the side a chat alone makes",
      windowOf([chatTab], "chat"),
      1,
      BROWSER_HREF,
    ],
    [
      "the side an empty new chat alone makes",
      windowOf([newTab("n")], "n"),
      1,
      BROWSER_HREF,
    ],
    [
      "the page side across from a chat",
      windowOf([chatTab, page("a", 1)], "a", "chat"),
      1,
      BROWSER_HREF,
    ],
    [
      "the chat's own side across from a page",
      windowOf([chatTab, page("a", 1)], "chat", "a"),
      0,
      NEW_CHAT,
    ],
    ["the side a page alone makes", windowOf([page("a")], "a"), 1, NEW_CHAT],
    [
      "beside two chats split on purpose",
      windowOf([chatTab, onRight(newTab("n", undefined, "draft-1"))], "n"),
      1,
      NEW_CHAT,
    ],
    ["a chat alone's own side", windowOf([chatTab], "chat"), 0, NEW_CHAT],
  ])("%s", (_label, state, side, expected) => {
    expect(newTabHrefOn(state, G, side)).toBe(expected);
  });
});

describe("isFollowedTo", () => {
  const mine = page("mine", 1, CHAT);
  const next = page("next", 1, CHAT);
  const follows = (
    tabs: WindowTab[],
    [focused, beside]: [string, string],
    { persons, to = "next" }: { persons?: string; to?: string } = {},
  ) =>
    isFollowedTo(groupLayoutOf(windowOf(tabs, focused, beside), G), to, {
      chat: CHAT,
      isPersons: (tab) => tab.id === persons,
    });

  it("comes up over the agent's own working page", () => {
    expect(follows([chatTab, mine, next], ["chat", "mine"])).toBe(true);
  });

  it.each<[string, boolean]>([
    [
      "with the keyboard on that side",
      follows([chatTab, mine, next], ["mine", "chat"]),
    ],
    [
      "over a page the person opened",
      follows([chatTab, page("a", 1), next], ["chat", "a"]),
    ],
    [
      "over a page the agent showed them",
      follows(
        [chatTab, { ...mine, shownToPerson: true }, next],
        ["chat", "mine"],
      ),
    ],
    [
      "over a page they used or picked",
      follows([chatTab, mine, next], ["chat", "mine"], { persons: "mine" }),
    ],
    [
      "over the chat, for a page behind it on its side",
      follows([chatTab, page("own", undefined, CHAT), mine], ["mine", "chat"], {
        to: "own",
      }),
    ],
  ])("stays behind %s", (_label, isFollowed) => {
    expect(isFollowed).toBe(false);
  });

  it("leaves a page given its tab as the agent acts in it behind, to be followed to", () => {
    const layout = groupLayoutOf(windowOf([chatTab, mine], "chat", "mine"), G);
    expect(
      agentPlacementOf(layout, { chatTab: "chat", waits: true }),
    ).toMatchObject({ front: false, side: 1 });
    expect(agentPlacementOf(layout, { chatTab: "chat" })).toMatchObject({
      front: true,
      side: 1,
    });
  });
});
