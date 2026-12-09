import { describe, expect, it } from "vitest";

import { type LayoutTab } from "../../schemas/group-layout";
import {
  groupLayoutModelNote,
  layoutChangesModelNote,
  layoutTabName,
  notChangedWorkedIn,
  notOpenedBehind,
  notShownOver,
  showingLine,
  tabGroupModelNote,
  tabPlace,
} from "./group-layout-model-text";

const CHAT: LayoutTab = {
  address: "instrument://chat/2026-11-13-prices",
  id: "2026-11-13-prices",
  isThisChat: true,
  isUp: true,
  kind: "chat",
  title: "Help desk prices",
};
const ZENDESK: LayoutTab = {
  address: "https://www.zendesk.com/pricing",
  id: "tab_01ZEN",
  isUp: true,
  kind: "website",
  title: "Zendesk pricing",
};
const DOWNLOADS: LayoutTab = {
  address: "/Users/mac-user/Downloads",
  id: "tab_01DL",
  kind: "folder",
  title: "Downloads",
};
const NEW_CHAT: LayoutTab = {
  address: "instrument://new-chat",
  id: "tab_01NEW",
  kind: "newChat",
  title: "New chat",
};

const NOTES: LayoutTab = {
  address: "/Users/mac-user/Documents/notes.md",
  id: "tab_01NOTES",
  kind: "file",
  title: "notes.md",
};
const G2: LayoutTab = {
  address: "https://www.g2.com/compare",
  id: "tab_01G2",
  kind: "website",
  title: "Compare help desks",
};
const SETTINGS: LayoutTab = {
  address: "instrument://screen/settings",
  id: "tab_01SET",
  kind: "builtIn",
  title: "Settings",
};

const MESSAGES_PAGE: LayoutTab = {
  address: "instrument://app/apple-messages",
  id: "tab_01MSG",
  kind: "builtIn",
  title: "Messages",
};

const GROUP = { id: "group_prices" };

describe("groupLayoutModelNote", () => {
  it("names each side's tabs, the one each shows, the keyboard's side and this chat, and what shows beside it", () => {
    expect(
      groupLayoutModelNote({
        focused: 0,
        group: GROUP,
        sides: [
          { tabs: [{ ...CHAT, title: "Renewal reminders" }, NOTES] },
          { tabs: [ZENDESK, G2] },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_prices):
      left: you (showing) · /Users/mac-user/Documents/notes.md [tab_01NOTES]
      right: zendesk.com/pricing [tab_01ZEN] (showing) · g2.com/compare [tab_01G2]
      </instrument-system-note>"
    `);
  });

  it("says this chat is hidden behind the page covering it", () => {
    expect(
      groupLayoutModelNote({
        focused: 0,
        group: GROUP,
        sides: [
          { tabs: [{ ...DOWNLOADS, isUp: true }, SETTINGS] },
          {
            tabs: [
              { ...CHAT, isUp: false },
              { ...ZENDESK, isUp: true },
              NEW_CHAT,
            ],
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_prices):
      left: [folder] /Users/mac-user/Downloads [tab_01DL] (showing) · [app] Settings [tab_01SET]
      right: you · zendesk.com/pricing [tab_01ZEN] (showing) · New Tab [tab_01NEW]
      </instrument-system-note>"
    `);
  });

  it("names one side's tabs on one line", () => {
    expect(
      groupLayoutModelNote({
        focused: 0,
        group: GROUP,
        sides: [{ tabs: [CHAT, { ...DOWNLOADS, isUp: false }] }],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_prices):
      you (showing) · [folder] /Users/mac-user/Downloads [tab_01DL]
      </instrument-system-note>"
    `);
  });

  it("cuts a long address", () => {
    expect(
      groupLayoutModelNote({
        focused: 0,
        group: GROUP,
        sides: [
          {
            tabs: [
              CHAT,
              {
                ...ZENDESK,
                address: `https://www.google.com/search?q=${"help+desk+".repeat(12)}`,
                isUp: false,
              },
            ],
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_prices):
      you (showing) · google.com/search?q=help+desk+help+desk+help+desk+help+desk+help+desk+help+desk… [tab_01ZEN]
      </instrument-system-note>"
    `);
  });

  it("says when the window shows another group", () => {
    expect(
      groupLayoutModelNote({
        focused: 0,
        group: GROUP,
        isShown: false,
        sides: [{ tabs: [CHAT] }],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_prices):
      you (showing)
      The window shows another tab group, so none of this is on screen.
      </instrument-system-note>"
    `);
  });

  it("says the chat alone in a line", () => {
    expect(
      groupLayoutModelNote({
        focused: 0,
        group: GROUP,
        sides: [{ tabs: [CHAT] }],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_prices):
      you (showing)
      </instrument-system-note>"
    `);
  });
});

describe("a group nothing of the app is on screen to show", () => {
  it("says why in its note, its showing line and a tab's place", () => {
    const layout = (outOfSight: "hidden" | "minimized" | "noWindow") => ({
      focused: 0,
      group: GROUP,
      outOfSight,
      sides: [{ tabs: [CHAT] }, { tabs: [ZENDESK] }],
    });
    // The exact words the model reads, so review shows a change to them.
    expect({
      hidden: showingLine(layout("hidden")),
      minimized: tabPlace(layout("minimized"), ZENDESK.id),
      noWindow: groupLayoutModelNote({ ...layout("noWindow"), isShown: false }),
    }).toMatchInlineSnapshot(`
      {
        "hidden": "The window is hidden, so none of this is on screen. This group shows: you on the left; zendesk.com/pricing on the right, beside you.",
        "minimized": "showing on the right side, beside you; the window is minimized, so it is not on screen",
        "noWindow": "
      <instrument-system-note>
      Your tab group (group_prices):
      left: you (showing)
      right: zendesk.com/pricing [tab_01ZEN] (showing)
      No window is open, so none of this is on screen.
      </instrument-system-note>",
      }
    `);
  });
});

describe("notOpenedBehind", () => {
  const ask = {
    again: "instrument window show notes.html",
    shows: "file",
  } as const;

  it("names the side across from the chat and the tab up there, or neither where the window did not say", () => {
    // The exact words the model reads, so review shows a change to them.
    expect({
      chatOnTheRight: notOpenedBehind(
        {
          focused: 0,
          group: GROUP,
          sides: [{ tabs: [ZENDESK] }, { tabs: [CHAT] }],
        },
        ask,
      ),
      overThisChat: notOpenedBehind(
        {
          focused: 0,
          group: GROUP,
          sides: [{ tabs: [{ ...CHAT, isUp: false }, ZENDESK] }],
        },
        ask,
      ),
      unread: notOpenedBehind(undefined, ask),
    }).toMatchInlineSnapshot(`
      {
        "chatOnTheRight": "Not opened: the user is working on the left side, in zendesk.com/pricing, and a tab opened there would wait behind it unseen; the right side shows this chat, and nothing opens there. Put the file in your reply's files fence and they open it from there. When their message asked to see it now: instrument window show notes.html --front (over their tab); to open it out of their way: instrument window show notes.html --behind (behind it)",
        "overThisChat": "Not opened: the user is working in zendesk.com/pricing, which is up over this chat, and opening it would split their view in half. Put the file in your reply's files fence and they open it from there. When their message asked to see it now: instrument window show notes.html --front (over their tab); to open it out of their way: instrument window show notes.html --behind (behind it)",
        "unread": "Not opened: the user is working on the side it would open on, and a tab opened there would wait behind theirs unseen. Put the file in your reply's files fence and they open it from there. When their message asked to see it now: instrument window show notes.html --front (over their tab); to open it out of their way: instrument window show notes.html --behind (behind it)",
      }
    `);
  });
});

describe("notShownOver", () => {
  const ask = {
    again: "instrument window show tab_01G2 --front",
    tabId: "tab_01G2",
  } as const;

  it("names the tab the user is working in, its side and its group where it is another's, or none where the window did not say", () => {
    const split = {
      focused: 1,
      group: GROUP,
      sides: [{ tabs: [CHAT] }, { tabs: [ZENDESK, G2] }],
    };
    // The exact words the model reads, so review shows a change to them.
    expect({
      oneSide: notShownOver(
        { focused: 0, group: GROUP, sides: [{ tabs: [ZENDESK, G2] }] },
        ask,
      ),
      otherGroup: notShownOver(split, {
        ...ask,
        inGroup: '"Pricing" instrument://group/group_b',
      }),
      overThisChat: notShownOver(
        {
          focused: 0,
          group: GROUP,
          sides: [{ tabs: [CHAT, G2] }],
        },
        ask,
      ),
      split: notShownOver(split, ask),
      unread: notShownOver(undefined, ask),
    }).toMatchInlineSnapshot(`
      {
        "oneSide": "Not shown: the user is working in zendesk.com/pricing, and tab_01G2 would come up over it. Link it in your reply (instrument://tab/tab_01G2) and they open it from there. When their message asked to see it now: instrument window show tab_01G2 --front (over their tab)",
        "otherGroup": "Not shown: the user is working on the right side of the tab group "Pricing" instrument://group/group_b, in zendesk.com/pricing, and tab_01G2 would come up over it. Link it in your reply (instrument://tab/tab_01G2) and they open it from there. When their message asked to see it now: instrument window show tab_01G2 --front (over their tab)",
        "overThisChat": "Not shown: the user is working in this chat, and tab_01G2 would come up over it. Link it in your reply (instrument://tab/tab_01G2) and they open it from there. When their message asked to see it now: instrument window show tab_01G2 --front (over their tab)",
        "split": "Not shown: the user is working on the right side, in zendesk.com/pricing, and tab_01G2 would come up over it. Link it in your reply (instrument://tab/tab_01G2) and they open it from there. When their message asked to see it now: instrument window show tab_01G2 --front (over their tab)",
        "unread": "Not shown: the user is working in the tab up on its side, and tab_01G2 would come up over it. Link it in your reply (instrument://tab/tab_01G2) and they open it from there. When their message asked to see it now: instrument window show tab_01G2 --front (over their tab)",
      }
    `);
  });
});

describe("notChangedWorkedIn", () => {
  const ask = {
    again: "instrument window close tab_01ZEN --anyway",
    done: "closed",
    tabId: "tab_01ZEN",
    verb: "close it",
  };

  it("names the tab the user is working in, its side and its group where it is another's, or its id alone where the window did not say", () => {
    const split = {
      focused: 1,
      group: GROUP,
      sides: [{ tabs: [CHAT] }, { tabs: [ZENDESK, G2] }],
    };
    // The exact words the model reads, so review shows a change to them.
    expect({
      oneSide: notChangedWorkedIn(
        { focused: 0, group: GROUP, sides: [{ tabs: [ZENDESK, G2] }] },
        ask,
      ),
      otherGroup: notChangedWorkedIn(split, {
        ...ask,
        inGroup: '"Pricing" instrument://group/group_b',
      }),
      split: notChangedWorkedIn(split, ask),
      unread: notChangedWorkedIn(undefined, ask),
    }).toMatchInlineSnapshot(`
      {
        "oneSide": "Not closed: the user is working in zendesk.com/pricing (tab_01ZEN). Ask them in your reply before you close it. To close it anyway: instrument window close tab_01ZEN --anyway",
        "otherGroup": "Not closed: the user is working in zendesk.com/pricing (tab_01ZEN) on the right side of the tab group "Pricing" instrument://group/group_b. Ask them in your reply before you close it. To close it anyway: instrument window close tab_01ZEN --anyway",
        "split": "Not closed: the user is working in zendesk.com/pricing (tab_01ZEN) on the right side. Ask them in your reply before you close it. To close it anyway: instrument window close tab_01ZEN --anyway",
        "unread": "Not closed: the user is working in tab_01ZEN. Ask them in your reply before you close it. To close it anyway: instrument window close tab_01ZEN --anyway",
      }
    `);
  });
});

describe("tabPlace", () => {
  it("says the side, whether it shows, and how it stands against this chat", () => {
    const PAGE: LayoutTab = { ...G2, id: "tab_new", isUp: true };
    const HIDDEN = { ...PAGE, isUp: false };
    const place = (layout: Omit<Parameters<typeof tabPlace>[0], "group">) =>
      tabPlace({ group: GROUP, ...layout }, "tab_new");
    expect({
      beside: place({
        focused: 0,
        sides: [
          { tabs: [CHAT] },
          { tabs: [{ ...ZENDESK, isUp: false }, PAGE] },
        ],
      }),
      covering: place({
        focused: 1,
        sides: [
          { tabs: [ZENDESK] },
          { tabs: [{ ...CHAT, isUp: false }, PAGE] },
        ],
      }),
      hiddenWhereTheyWork: place({
        focused: 1,
        sides: [{ tabs: [CHAT] }, { tabs: [ZENDESK, HIDDEN] }],
      }),
      notOnScreen: place({
        focused: 0,
        isShown: false,
        sides: [{ tabs: [CHAT] }, { tabs: [PAGE] }],
      }),
      overHiddenChat: place({
        focused: 0,
        sides: [
          {
            tabs: [
              { ...CHAT, isUp: false },
              { ...NOTES, isUp: true },
            ],
          },
          { tabs: [PAGE] },
        ],
      }),
    }).toMatchInlineSnapshot(`
      {
        "beside": "showing on the right side, beside you",
        "covering": "showing on your side, the right, covering this chat, which is hidden until the user switches back to it",
        "hiddenWhereTheyWork": "hidden on the right side, beside you, behind zendesk.com/pricing, since the user is working on that side",
        "notOnScreen": "showing on the right side, beside you; the window shows another tab group now, so it is not on screen",
        "overHiddenChat": "showing on the right side",
      }
    `);
  });

  it("says a page behind a chat alone comes up on input, until it has", () => {
    const layout = {
      focused: 0,
      group: GROUP,
      sides: [{ tabs: [CHAT, { ...G2, id: "tab_new", isUp: false }] }],
    };
    expect({
      broughtAcrossOnce: tabPlace(layout, "tab_new"),
      waiting: tabPlace(layout, "tab_new", { comesAcross: true }),
    }).toMatchInlineSnapshot(`
      {
        "broughtAcrossOnce": "hidden in the group's one side, behind you",
        "waiting": "hidden in the group's one side, behind you; it comes up beside you when you click or type in it",
      }
    `);
  });
});

describe("layoutChangesModelNote", () => {
  it("names every kind of change in one line", () => {
    expect(
      layoutChangesModelNote({
        changes: [
          { change: "closed", tab: DOWNLOADS },
          { change: "movedOut", tab: NEW_CHAT, to: "group_launch" },
          { beside: true, change: "opened", side: "left", tab: ZENDESK },
          {
            change: "navigated",
            from: {
              address: "https://www.intercom.com/pricing",
              kind: "website",
              title: "Intercom pricing",
            },
            tab: ZENDESK,
          },
          {
            beside: true,
            change: "movedIn",
            from: "group_launch",
            side: "left",
            tab: DOWNLOADS,
          },
          { change: "moved", from: "left", tab: CHAT, to: "right" },
          {
            after: "Zendesk pricing",
            beside: true,
            change: "moved",
            from: "left",
            tab: DOWNLOADS,
            to: "left",
          },
          { change: "moved", from: "right", tab: ZENDESK, to: undefined },
          { change: "shown", side: "right", tab: { ...G2, isUp: true } },
          { change: "shown", side: undefined, tab: CHAT },
          { change: "groupShown", isShown: false },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group changes: closed [folder] /Users/mac-user/Downloads [tab_01DL]; New Tab [tab_01NEW] moved out to the tab group group_launch; opened zendesk.com/pricing [tab_01ZEN] (showing) on the left; tab_01ZEN went to zendesk.com/pricing; [folder] /Users/mac-user/Downloads [tab_01DL] moved in from the tab group group_launch on the left; moved you (showing) to the right; moved [folder] /Users/mac-user/Downloads [tab_01DL] after Zendesk pricing; moved zendesk.com/pricing [tab_01ZEN] (showing) into the one side; the right shows g2.com/compare [tab_01G2]; now showing you; the window shows another tab group, so none of this one is on screen.
      </instrument-system-note>"
    `);
  });

  it("says the chat moved to another group", () => {
    expect(
      layoutChangesModelNote({
        changes: [
          { change: "chatMoved", from: "group_prices", to: "group_launch" },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group changes: you moved to the tab group group_launch.
      </instrument-system-note>"
    `);
  });
});

describe("tabGroupModelNote", () => {
  const layout = {
    focused: 0,
    group: GROUP,
    sides: [{ tabs: [CHAT, ZENDESK] }],
  };
  const opened = {
    changes: [{ change: "opened" as const, side: undefined, tab: ZENDESK }],
  };

  it("says the whole group with no changes beside it, and only the changes with them", () => {
    expect({
      first: tabGroupModelNote({ layout }),
      later: tabGroupModelNote({ changes: opened, layout }),
      neither: tabGroupModelNote({}),
    }).toMatchInlineSnapshot(`
      {
        "first": "
      <instrument-system-note>
      Your tab group (group_prices):
      you (showing) · zendesk.com/pricing [tab_01ZEN] (showing)
      </instrument-system-note>",
        "later": "
      <instrument-system-note>
      Tab group changes: opened zendesk.com/pricing [tab_01ZEN] (showing).
      </instrument-system-note>",
        "neither": undefined,
      }
    `);
  });

  it("says the whole group again in another group", () => {
    expect(
      tabGroupModelNote({
        changes: {
          changes: [
            { change: "chatMoved", from: "group_prices", to: "group_launch" },
          ],
        },
        layout: { ...layout, group: { id: "group_launch" } },
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your tab group (group_launch):
      you (showing) · zendesk.com/pricing [tab_01ZEN] (showing)
      </instrument-system-note>"
    `);
  });
});

describe("an app's page", () => {
  it("names the app it is about by its address", () => {
    expect(layoutTabName(MESSAGES_PAGE)).toBe(
      "[app] Messages · instrument://app/apple-messages",
    );
  });
});
