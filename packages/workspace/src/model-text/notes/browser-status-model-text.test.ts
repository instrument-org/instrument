import { describe, expect, it } from "vitest";

import {
  browserStatusChangesModelNote,
  browserStatusModelNote,
} from "./browser-status-model-text";

describe("browserStatusModelNote", () => {
  it("groups the pages by site, and leaves out what each costs", () => {
    expect(
      browserStatusModelNote({
        status: "tabs",
        tabs: [
          {
            id: "t1",
            memoryMb: 120,
            onScreen: true,
            openedBy: "handed",
            title: "Inbox",
            url: "https://mail.example.com/",
          },
          {
            asleep: true,
            cpuPercent: 7,
            id: "t2",
            memoryMb: 310,
            onScreen: false,
            openedBy: "task",
            title: "Play these",
            unloadsInMin: 15,
            url: "https://music.example.com/",
          },
          {
            id: "t3",
            memoryMb: 80,
            onScreen: false,
            openedBy: "task",
            sharedWith: ["t4"],
            unloadsInMin: 5,
            url: "https://example.com/",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group pages (3), open until someone closes them:
      - mail.example.com: t1 "Inbox" (on screen)
      - music.example.com: t2 "Play these" (opened by an agent, asleep)
      - example.com: t3 (untitled) (opened by an agent)
      </instrument-system-note>"
    `);
  });

  it("says which tabs the app closed, and why", () => {
    expect(
      browserStatusModelNote({
        closed: [
          {
            id: "t9",
            reason: "tabCap",
            title: "Old results",
            url: "https://example.com/old",
          },
        ],
        status: "tabs",
        tabs: [],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user's tab group has no pages open now. The app closed a tab this chat's agents opened, t9 at https://example.com/old ("Old results"): the chat had more than 20 tabs its agents opened out of the user's sight, and the one left alone longest that the user never used closes first. Tabs the user used stay until someone closes them, so close the tabs you opened once you are done with them.
      </instrument-system-note>"
    `);
  });

  it("says which tabs closed with the last turn, apart from the cap's", () => {
    expect(
      browserStatusModelNote({
        closed: [
          {
            id: "t2",
            reason: "turnEnd",
            title: "Field guide",
            url: "https://example.com/list",
          },
        ],
        status: "tabs",
        tabs: [],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user's tab group has no pages open now. The app closed a tab this chat's agents opened that nobody was working in and the user never used, t2 at https://example.com/list ("Field guide"), as your last turn ended. Open the address again if the work needs it. Tabs the user used stay until someone closes them, so close the tabs you opened once you are done with them.
      </instrument-system-note>"
    `);
  });

  it("reads a picture stored before tabs had a standing", () => {
    expect(
      browserStatusModelNote({
        status: "tabs",
        tabs: [{ id: "t1", openedBy: "task", url: "https://example.com/" }],
      }),
    ).toContain("- example.com: t1 (untitled) (opened by an agent)");
  });

  it("names a page an agent opened with no tab", () => {
    expect(
      browserStatusModelNote({
        status: "tabs",
        tabs: [
          {
            id: "t1",
            onScreen: false,
            openedBy: "task",
            tabless: true,
            title: "Menu",
            url: "https://example.com/menu",
          },
        ],
      }),
    ).toContain('- example.com: t1 "Menu" (opened by an agent, no tab)');
  });

  it("names a tab whose page is unloaded, and says it comes back when used", () => {
    expect(
      browserStatusModelNote({
        status: "tabs",
        tabs: [
          { id: "t1", onScreen: true, url: "https://mail.example.com/" },
          {
            id: "t2",
            openedBy: "task",
            title: "Your Orders",
            unloaded: true,
            url: "https://shop.example.com/orders",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group pages (2), open until someone closes them:
      - mail.example.com: t1 (untitled) (on screen)
      - shop.example.com: t2 "Your Orders" (opened by an agent, page unloaded)
      </instrument-system-note>"
    `);
  });
});

describe("a page laid out narrower than the desktop width", () => {
  const tab = (narrow: object) => ({
    id: "t1",
    memoryMb: 400,
    onScreen: true,
    url: "https://example.com/account",
    ...narrow,
  });

  it("names the person's zoom", () => {
    expect(
      browserStatusModelNote({
        status: "tabs",
        tabs: [tab({ layoutWidth: 700, personZoom: 125 })],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group pages (1), open until someone closes them:
      - example.com: t1 /account (on screen, laid out about 700 px wide at the person's 125% zoom)
      </instrument-system-note>"
    `);
  });

  it("gives the width of a page at 100%", () => {
    expect(
      browserStatusModelNote({
        status: "tabs",
        tabs: [tab({ layoutWidth: 450 })],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group pages (1), open until someone closes them:
      - example.com: t1 /account (on screen, laid out about 450 px wide)
      </instrument-system-note>"
    `);
  });

  it("names a page that changed to narrow", () => {
    expect(
      browserStatusChangesModelNote(
        { status: "tabs", tabs: [tab({})] },
        { status: "tabs", tabs: [tab({ layoutWidth: 900 })] },
      ),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group pages: example.com t1 /account (laid out about 900 px wide).
      </instrument-system-note>"
    `);
  });
});

describe("the pages a task starts with, and what changes after", () => {
  // The chat's session, and a task's, by the ids a part names them by.
  const CHAT = "ses_chat";
  const TASK = "ses_task4";
  const t6 = { handle: "t6", session: "ses_task6" };
  const pages = [
    {
      id: "tab_01XWEK8T",
      memoryMb: 400,
      openedBy: "task" as const,
      openedIn: { session: CHAT },
      title: "Reposting linkedin post - work@example.com - Gmail",
      url: "https://mail.google.com/mail/u/0/#inbox/FMfcgz",
      workedIn: { session: CHAT },
    },
    {
      asleep: true,
      id: "tab_01PCTB7T",
      memoryMb: 300,
      onScreen: false,
      title: "agent-reference - work@example.com - Gmail",
      url: "https://mail.google.com/mail/u/0/#search/agent-reference",
    },
    {
      id: "tab_016CGMFJ",
      openedBy: "task" as const,
      openedIn: t6,
      title: "Search results - work@example.com - Gmail",
      url: "https://mail.google.com/mail/u/0/#search/invite",
      workedIn: { ...t6, working: false },
    },
    {
      id: "tab_014JBG5C",
      title: "Your Instrument private beta invite - me@example.org - Gmail",
      url: "https://mail.google.com/mail/u/2/#inbox/QgrcJH",
    },
    {
      id: "tab_01GG5YRW",
      onScreen: true,
      title: "Beta invite for Aaron Ortbals",
      url: "https://www.notion.so/Beta-invite-1f2e",
    },
  ];
  const group = {
    focused: 0,
    group: { id: "group_01OUTREACH" },
    sides: [
      {
        tabs: [
          {
            address: "instrument://chat/x",
            id: "tab_01CHAT",
            isThisChat: true,
            isUp: true,
            kind: "chat" as const,
            title: "Beta outreach",
          },
          {
            address: "/Users/mac-user/Instrument/Beta outreach roster.md",
            id: "tab_01ROSTER",
            kind: "file" as const,
            title: "Beta outreach roster.md",
          },
        ],
      },
      {
        tabs: pages.map((page) => ({
          address: page.url,
          id: page.id,
          ...(page.onScreen === true ? { isUp: true } : {}),
          kind: "website" as const,
          title: page.title,
        })),
      },
    ],
  };

  it("tells a task the whole group at its start", () => {
    // The text the model reads, pinned so review shows a change to it.
    expect(browserStatusModelNote({ group, status: "tabs", tabs: pages }, TASK))
      .toMatchInlineSnapshot(`
        "
        <instrument-system-note>
        On screen: the chat on the left, notion.so tab_01GG5YRW "Beta invite for Aaron Ortbals" on the right.
        Tab group pages (5), open until someone closes them:
        - mail.google.com (u/0): tab_01XWEK8T "Reposting linkedin post - work@example.com - Gmail" (opened by the chat, worked in it last); tab_01PCTB7T "agent-reference - work@example.com - Gmail" (asleep); tab_016CGMFJ "Search results - work@example.com - Gmail" (opened by t6, worked in it, idle now)
        - mail.google.com (u/2): tab_014JBG5C "Your Instrument private beta invite - me@example.org - Gmail"
        - notion.so: tab_01GG5YRW "Beta invite for Aaron Ortbals" (showing on the right)
        Also in the tab group: /Users/mac-user/Instrument/Beta outreach roster.md [tab_01ROSTER]
        </instrument-system-note>"
      `);
  });

  it("tells the chat what opened, closed, moved on, or changed hands, and nothing for what a page costs", () => {
    const [mail, search, held, personal] = pages;
    // The text the model reads, pinned so review shows a change to it.
    expect(
      browserStatusChangesModelNote(
        { status: "tabs", tabs: pages },
        {
          status: "tabs",
          tabs: [
            {
              ...mail!,
              memoryMb: 900,
              title: "Inbox (4) - work@example.com - Gmail",
              url: "https://mail.google.com/mail/u/0/#inbox",
            },
            search!,
            { ...held!, workedIn: { ...t6, working: true } },
            {
              ...personal!,
              url: "https://calendar.google.com/calendar/u/2/r",
              title: "Google Calendar - Week",
            },
            {
              id: "tab_01NEW",
              openedBy: "task",
              openedIn: { session: CHAT },
              title: "Pricing",
              url: "https://linear.app/acme/pricing",
            },
          ],
        },
        CHAT,
      ),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tab group pages: mail.google.com (u/0) tab_016CGMFJ "Search results - work@example.com - Gmail" (opened by t6, at work in it); tab_014JBG5C went to calendar.google.com (u/2) "Google Calendar - Week"; new linear.app tab_01NEW "Pricing" (opened by you); gone notion.so tab_01GG5YRW "Beta invite for Aaron Ortbals".
      </instrument-system-note>"
    `);
  });

  it("says nothing when only a page's memory, sleep or title changed", () => {
    expect(
      browserStatusChangesModelNote(
        { status: "tabs", tabs: pages },
        {
          status: "tabs",
          tabs: pages.map((page) => ({
            ...page,
            asleep: true,
            memoryMb: 1200,
            title: `${page.title} (2)`,
          })),
        },
        CHAT,
      ),
    ).toBe("");
  });
});
