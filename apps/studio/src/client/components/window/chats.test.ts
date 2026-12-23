import {
  type ChatId,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  activityLabel,
  byActivity,
  byLastUserMessage,
  byNewestChat,
  type Chat,
  chatAsSent,
  type ChatFilters,
  chatTabMark,
  dayHeading,
  draftName,
  draftTitle,
  emptyLineFor,
  type Filterable,
  hasWords,
  inPlace,
  matchesFilters,
  NO_FILTERS,
  outsideFilters,
  type RailChatMark,
  railMarkOf,
  projectSearch,
  searchPlaceholderFor,
  strongestMark,
  wordRanges,
} from "./chats";
import { type Draft } from "@/shared/drafts";
import { chatHref } from "@/shared/window/window-href";

function chat({
  holds,
  ...overrides
}: Partial<Omit<Filterable, "holds">> & {
  holds?: Partial<Filterable["holds"]>;
} = {}): Filterable {
  return {
    archived: false,
    holds: { apps: [], files: [], sites: [], ...holds },
    firstAsk: "",
    bookmarked: false,
    status: "idle",
    title: "",
    unread: false,
    ...overrides,
  };
}

/** A chat with every kind of words a row shows, for the search to find. */
function wordyChat(): Filterable {
  return chat({
    holds: {
      apps: ["gmail"],
      files: ["/Users/sam/chat/out/Protein-Report.md"],
      sites: ["amazon.com"],
    },
    latest: { text: "Ready to drink, chocolate first." },
    firstAsk: "Find the best RTD protein drink",
    title: "Best priced protein drink",
    project: "shopping",
  });
}

const PROJECT_NAMES = new Map([["shopping", "Shopping"]]);

describe("outsideFilters", () => {
  const chats = [
    wordyChat(),
    chat({ archived: true, title: "Protein powder returns" }),
    chat({ title: "Protein bars", project: "house" }),
    chat({ title: "Roof repair" }),
  ];

  it("finds the chats the words turn up on that the place keeps out", () => {
    // The inbox hides the archived one.
    expect(
      outsideFilters(
        chats,
        { ...NO_FILTERS, search: "protein" },
        PROJECT_NAMES,
      ).map((each) => each.title),
    ).toEqual(["Protein powder returns"]);
  });

  it("finds nothing when nothing is searched for, whatever the filters hide", () => {
    expect(outsideFilters(chats, { ...NO_FILTERS, place: "archived" })).toEqual(
      [],
    );
  });
});

describe("matchesFilters", () => {
  it("narrows nothing with nothing set", () => {
    expect(matchesFilters(chat(), NO_FILTERS)).toBe(true);
  });

  it.each<[string, Partial<ChatFilters>, Filterable, Filterable]>([
    [
      "replies not yet seen",
      { tags: ["unread"] },
      chat({ unread: true }),
      chat({ archived: true, unread: true }),
    ],
    [
      "been put away",
      { place: "archived" },
      chat({ archived: true }),
      chat({ unread: true }),
    ],
    [
      "a bookmark",
      { tags: ["bookmarked"] },
      chat({ bookmarked: true }),
      chat({ archived: true, bookmarked: true }),
    ],
    [
      "an app",
      { apps: ["gmail"] },
      chat({ holds: { apps: ["gmail"] } }),
      chat({ holds: { apps: ["github"] } }),
    ],
    [
      "the words",
      { search: "protein" },
      chat({ title: "Best priced protein drink" }),
      chat({ title: "MLS standings" }),
    ],
  ])("keeps what has %s and drops the rest", (_, group, kept, dropped) => {
    const filters = { ...NO_FILTERS, ...group };
    expect(matchesFilters(kept, filters)).toBe(true);
    expect(matchesFilters(dropped, filters)).toBe(false);
  });

  it("holds no chat in the drafts, since a draft is not a chat yet", () => {
    const filters: ChatFilters = { ...NO_FILTERS, place: "drafts" };
    expect(matchesFilters(chat(), filters)).toBe(false);
    expect(matchesFilters(chat({ unread: true }), filters)).toBe(false);
    expect(matchesFilters(wordyChat(), filters, PROJECT_NAMES)).toBe(false);
  });

  it("keeps every chat not put away in the inbox, whatever it holds", () => {
    const filters: ChatFilters = { ...NO_FILTERS, place: undefined };
    expect(matchesFilters(chat(), filters)).toBe(true);
    expect(matchesFilters(chat({ unread: true }), filters)).toBe(true);
    expect(matchesFilters(chat({ status: "waiting" }), filters)).toBe(true);
    expect(matchesFilters(chat({ archived: true }), filters)).toBe(false);
  });

  it.each<[string, ChatFilters, Filterable]>([
    ["Unread", { ...NO_FILTERS, tags: ["unread"] }, chat({ unread: true })],
    [
      "an app",
      { ...NO_FILTERS, apps: ["gmail"] },
      chat({ holds: { apps: ["gmail"] } }),
    ],
    [
      "the words",
      { ...NO_FILTERS, search: "protein" },
      chat({ title: "Protein drink" }),
    ],
  ])("leaves a chat put away out of %s", (_, filters, kept) => {
    expect(matchesFilters(kept, filters)).toBe(true);
    expect(matchesFilters({ ...kept, archived: true }, filters)).toBe(false);
  });

  it.each([
    ["the title", "priced"],
    ["the ask", "rtd"],
    ["the latest line", "chocolate"],
    ["a project's name", "shopping"],
    ["a file's name", "protein-report"],
    ["a site", "amazon"],
    ["an app", "gmail"],
  ])("finds a word in %s, whatever its case", (_, search) => {
    const filters = { ...NO_FILTERS, search: search.toUpperCase() };
    expect(matchesFilters(wordyChat(), filters, PROJECT_NAMES)).toBe(true);
    expect(matchesFilters(chat(), filters, PROJECT_NAMES)).toBe(false);
  });

  it("wants every word searched for, wherever each turns up", () => {
    expect(
      matchesFilters(
        wordyChat(),
        { ...NO_FILTERS, search: "  chocolate  amazon " },
        PROJECT_NAMES,
      ),
    ).toBe(true);
    expect(
      matchesFilters(
        wordyChat(),
        { ...NO_FILTERS, search: "chocolate costco" },
        PROJECT_NAMES,
      ),
    ).toBe(false);
    expect(
      matchesFilters(chat(), { ...NO_FILTERS, search: "   " }, PROJECT_NAMES),
    ).toBe(true);
  });

  it("reads a pill only by a name it was given", () => {
    const filters = { ...NO_FILTERS, search: "shopping" };
    expect(matchesFilters(wordyChat(), filters)).toBe(false);
    expect(matchesFilters(wordyChat(), filters, PROJECT_NAMES)).toBe(true);
  });

  it("reads any row's words the same way, for the rows that are not chats", () => {
    expect(hasWords("PROTEIN drink", ["Best priced protein", "drink"])).toBe(
      true,
    );
    expect(hasWords("protein costco", ["Best priced protein drink"])).toBe(
      false,
    );
    expect(hasWords("  ", [])).toBe(true);
  });

  it("wants any of a group's choices and all of the groups", () => {
    const filters = {
      ...NO_FILTERS,
      apps: ["gmail", "github"],
      tags: ["unread" as const],
    };
    expect(
      matchesFilters(
        chat({ holds: { apps: ["github"] }, unread: true }),
        filters,
      ),
    ).toBe(true);
    expect(
      matchesFilters(
        chat({ holds: { apps: ["linear"] }, unread: true }),
        filters,
      ),
    ).toBe(false);
    expect(matchesFilters(chat({ holds: { apps: ["gmail"] } }), filters)).toBe(
      false,
    );
  });

  it("narrows a mark by the search too", () => {
    const filters: ChatFilters = {
      ...NO_FILTERS,
      search: "protein",
      tags: ["bookmarked"],
    };
    expect(
      matchesFilters(
        chat({ bookmarked: true, title: "Protein drink" }),
        filters,
      ),
    ).toBe(true);
    expect(
      matchesFilters(
        chat({ bookmarked: true, title: "MLS standings" }),
        filters,
      ),
    ).toBe(false);
    expect(matchesFilters(chat({ title: "Protein drink" }), filters)).toBe(
      false,
    );
  });
});

describe("the marks the search narrows by", () => {
  it("narrows the place the column stands in, so a bookmarked chat put away is only in Archived", () => {
    const bookmarked = chat({ archived: true, bookmarked: true });
    expect(
      matchesFilters(bookmarked, { ...NO_FILTERS, tags: ["bookmarked"] }),
    ).toBe(false);
    expect(
      matchesFilters(bookmarked, {
        ...NO_FILTERS,
        place: "archived",
        tags: ["bookmarked"],
      }),
    ).toBe(true);
  });

  it("wants every mark that is on", () => {
    const filters: ChatFilters = {
      ...NO_FILTERS,
      tags: ["bookmarked", "unread"],
    };
    expect(
      matchesFilters(chat({ bookmarked: true, unread: true }), filters),
    ).toBe(true);
    expect(matchesFilters(chat({ bookmarked: true }), filters)).toBe(false);
  });
});

describe("moving the column", () => {
  const searched = {
    ...NO_FILTERS,
    search: "fence",
    tags: ["bookmarked" as const],
  };

  it("leaves an app for a place, keeping the search and its marks", () => {
    expect(inPlace({ ...searched, apps: ["gmail"] }, "archived")).toEqual({
      ...searched,
      place: "archived",
    });
    expect(inPlace({ ...searched, place: "archived" }, undefined)).toEqual(
      searched,
    );
  });

  it("drops the marks in Drafts, since a draft carries neither", () => {
    expect(inPlace(searched, "drafts")).toEqual({
      ...searched,
      place: "drafts",
      tags: [],
    });
  });
});

describe("the projects' order", () => {
  it("puts the project with the newest chat first, and one with none by when it was made", () => {
    const projects = [
      { created: new Date(2026, 0, 1), id: "old" },
      { created: new Date(2026, 5, 1), id: "fresh" },
      { created: new Date(2026, 1, 1), id: "busy" },
      { created: new Date(2026, 2, 1), id: "quiet" },
    ];
    const chats = [
      { lastUserMessageAt: 50, project: "old" },
      { lastUserMessageAt: 90, project: "busy" },
      { lastUserMessageAt: 10, project: "busy" },
    ];
    expect(byNewestChat(projects, chats).map((project) => project.id)).toEqual([
      "busy",
      "old",
      "fresh",
      "quiet",
    ]);
  });
});

describe("day headings", () => {
  const now = new Date(2026, 10, 7, 15);
  it.each<[string, Date]>([
    ["Today", new Date(2026, 10, 7, 1)],
    ["Yesterday", new Date(2026, 10, 6, 23)],
    ["Tuesday", new Date(2026, 10, 3, 9)],
    ["October 30", new Date(2026, 9, 30, 9)],
    ["December 30, 2025", new Date(2025, 11, 30, 9)],
  ])("says %s", (heading, date) => {
    expect(dayHeading(date, now)).toBe(heading);
  });
});

describe("activity order", () => {
  it("puts the item something last happened in at the top", () => {
    const chats = [
      { id: "b", updatedAt: new Date(2026, 8, 15, 8).getTime() },
      { id: "d", updatedAt: new Date(2026, 8, 16, 11).getTime() },
      { id: "a", updatedAt: new Date(2026, 8, 14, 8).getTime() },
      { id: "c", updatedAt: new Date(2026, 8, 16, 9).getTime() },
    ];
    expect(byActivity(chats).map((row) => row.id)).toEqual([
      "d",
      "c",
      "b",
      "a",
    ]);
  });

  it("leaves the list it was given as it was", () => {
    const chats = [
      { id: "a", updatedAt: 1 },
      { id: "b", updatedAt: 2 },
    ];
    const sorted = byActivity(chats);
    expect(sorted).not.toBe(chats);
    expect(chats.map((row) => row.id)).toEqual(["a", "b"]);
  });
});

describe("chat order by the user's messages", () => {
  it("ignores agent activity and moves a chat when the user messages it", () => {
    const first = {
      id: "a",
      createdAt: 1,
      lastUserMessageAt: 3,
      messageCount: 0,
      updatedAt: 10,
    };
    const chats = [
      first,
      { id: "b", createdAt: 2, lastUserMessageAt: 4, updatedAt: 5 },
    ];
    expect(byLastUserMessage(chats).map((row) => row.id)).toEqual(["b", "a"]);
    first.updatedAt = 20;
    expect(byLastUserMessage(chats).map((row) => row.id)).toEqual(["b", "a"]);
    first.lastUserMessageAt = 6;
    expect(byLastUserMessage(chats).map((row) => row.id)).toEqual(["a", "b"]);
    expect(chats.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("keeps the given order for chats messaged at the same moment", () => {
    expect(
      byLastUserMessage([
        { id: "a", lastUserMessageAt: 1 },
        { id: "b", lastUserMessageAt: 3 },
        { id: "c", lastUserMessageAt: 3 },
      ]).map((row) => row.id),
    ).toEqual(["b", "c", "a"]);
  });
});

describe("the time at a row's end", () => {
  // A Wednesday afternoon.
  const now = new Date(2026, 8, 16, 14, 30);

  it.each([
    ["9:00 AM", new Date(2026, 8, 16, 9)],
    ["12:05 PM", new Date(2026, 8, 16, 12, 5)],
    ["Sep 15", new Date(2026, 8, 15, 23)],
    ["Sep 9", new Date(2026, 8, 9, 8)],
    ["Aug 14", new Date(2026, 7, 14, 8)],
    ["Dec 30, 2025", new Date(2025, 11, 30, 8)],
  ])("says %s", (label, date) => {
    expect(activityLabel(date, now)).toBe(label);
  });
});

describe("a draft's title", () => {
  it.each([
    ["the first line", "Guard the Nest\nbefore five", "Guard the Nest"],
    [
      "the first line that says anything",
      "\n  \n  Guard the Nest ",
      "Guard the Nest",
    ],
    ["a name for none", "", "New chat"],
    ["a name for only blank lines", " \n\t\n", "New chat"],
    [
      "the words as a person reads them, an app by its name",
      "Check [Gmail](instrument://app/gmail) for the invoice",
      "Check Gmail for the invoice",
    ],
    [
      "the words as a person reads them, a skill as its slash",
      "Use [$release](skill:release) to ship **this**",
      "Use /release to ship this",
    ],
  ])("is %s", (_, words, title) => {
    expect(draftTitle(words)).toBe(title);
  });
});

describe("a draft's name", () => {
  const file = (path: string) => ({ kind: "file" as const, path });
  const attached = (path: string) => ({
    ...file(path),
    mediaType: "text/plain",
    name: path,
    size: 1,
  });
  const comment = (instruction: string) => ({
    createdAt: 1,
    id: instruction,
    instruction,
    path: "/work/launch-plan.md",
    target: "line 5",
  });
  const PRICES = "/work/pricing.csv";
  const FOLDER = { kind: "folder" as const, path: "/work/Launch" };

  it.each<[string, Partial<Draft>, string | undefined]>([
    [
      "its words, whatever it holds",
      {
        asks: [comment("Cut this")],
        attached: [attached(PRICES)],
        words: "Hi",
      },
      "Hi",
    ],
    [
      "its first comment with words, over its files",
      {
        asks: [comment(""), comment("Use the **yearly** price")],
        attached: [attached(PRICES)],
      },
      "Use the yearly price",
    ],
    [
      "the file a comment with no words is on",
      { asks: [comment("")] },
      "launch-plan.md",
    ],
    [
      "one file by its whole name, as written",
      { attached: [attached("/work/a b c d e f g h i j k l *m* _n_.csv")] },
      "a b c d e f g h i j k l *m* _n_.csv",
    ],
    [
      "two files, over a folder, one in the draft's folder counted once",
      {
        attached: [attached(PRICES)],
        context: [FOLDER],
        inFolder: [attached(PRICES), attached("/work/plan.md")],
      },
      "pricing.csv and plan.md",
    ],
    [
      "the first of more files and how many more",
      {
        attached: [attached("/work/b.md"), attached("/work/c.md")],
        context: [file(PRICES)],
      },
      "pricing.csv and 2 more",
    ],
    ["its folder", { context: [FOLDER] }, "Launch"],
    [
      "nothing for only a page",
      { context: [{ kind: "link", url: "https://example.com/" }] },
      undefined,
    ],
    ["nothing for an empty one", { words: " \n" }, undefined],
  ])("is %s", (_, holding, name) => {
    expect(
      draftName({
        createdAt: 1,
        id: "draft-1",
        updatedAt: 1,
        words: "",
        ...holding,
      }),
    ).toBe(name);
  });
});

describe("wordRanges", () => {
  it.each<[string, string, null | number[]]>([
    ["Lisbon fares", "", null],
    ["Lisbon fares", "porto", null],
    ["Lisbon fares", "FARES", [7, 12]],
    ["Lisbon fares", "fares lis", [0, 3, 7, 12]],
    ["banana", "an", [1, 5]],
    ["banana", "ana nan", [1, 5]],
  ])("finds %j searched for %j", (text, search, ranges) => {
    expect(wordRanges(text, search)).toEqual(ranges);
  });
});

describe("a command menu search's ask of the projects", () => {
  it.each<[string, boolean, string]>([
    ["reading", false, "reading"],
    ["reading list", false, "reading list"],
    ["project", true, ""],
    ["Projects", true, ""],
    ["project reading", true, "reading"],
    ["reading project", true, "reading"],
    ["  reading   list projects ", true, "reading list"],
    ["project: reading", true, "reading"],
    // The word inside another is that other word.
    ["topical", false, "topical"],
    // A project with the word in its name is found by the rest of it.
    ["hot projects", true, "hot"],
    // Said twice, the second is part of the name.
    ["project project", true, "project"],
  ])("%j asks: %j, by the name %j", (words, isAsked, name) => {
    expect(projectSearch(words)).toEqual({ isAsked, name });
  });
});

describe("the rail's Chat dot", () => {
  const at = (
    overrides: Partial<{
      archived: boolean;
      status: Filterable["status"];
      unread: boolean;
      working: boolean;
    }> = {},
  ) => ({
    archived: false,
    status: "idle" as const,
    unread: false,
    working: false,
    ...overrides,
  });

  it.each<[string, ReturnType<typeof at>[], ReturnType<typeof railMarkOf>]>([
    ["no chats", [], undefined],
    ["every chat seen and at rest", [at(), at()], undefined],
    ["one unread", [at(), at({ unread: true })], "unread"],
    [
      "one working",
      [at({ unread: true }), at({ status: "working", working: true })],
      "working",
    ],
    // A card can wait on the user while a task of the chat works.
    ["a task working under a settled chat", [at({ working: true })], "working"],
    [
      "one waiting beside one working",
      [at({ status: "working", working: true }), at({ status: "waiting" })],
      "waiting",
    ],
    [
      "only put away chats",
      [at({ archived: true, status: "waiting", unread: true, working: true })],
      undefined,
    ],
  ])("%s: %j", (_label, chats, mark) => {
    expect(railMarkOf(chats)).toBe(mark);
    // The rail's Chat never wears the unread dot.
    expect(
      strongestMark(chats.flatMap((each) => railMarkOf([each]) ?? [])),
    ).toBe(mark === "unread" ? undefined : mark);
  });
});

describe("chatTabMark", () => {
  const ONE = ChatIdSchema.parse("2026-10-23-pricing-ab12");
  const OTHER = ChatIdSchema.parse("2026-10-23-quotes-cd34");
  const marks = new Map<ChatId, RailChatMark>([
    [ONE, "unread"],
    [OTHER, "waiting"],
  ]);

  it.each<
    [
      string,
      string,
      Map<ChatId, RailChatMark>,
      boolean,
      ReturnType<typeof chatTabMark>,
    ]
  >([
    [
      "an unread chat behind",
      chatHref(ONE),
      marks,
      false,
      { dot: "unread", isWorking: false },
    ],
    ["the same chat up", chatHref(ONE), marks, true, { isWorking: false }],
    [
      "a chat waiting behind",
      chatHref(OTHER),
      marks,
      false,
      { dot: "waiting", isWorking: false },
    ],
    [
      "a working chat up",
      chatHref(ONE),
      new Map([[ONE, "working"]]),
      true,
      { isWorking: true },
    ],
    ["the inbox", "/chats", marks, false, { isWorking: false }],
  ])("%s", (_label, href, chatMarks, isUp, expected) => {
    expect(chatTabMark(href, chatMarks, { isUp })).toEqual(expected);
  });
});

describe("a chat's head while its first message is on its way", () => {
  function started(overrides: Partial<Chat> = {}): Chat {
    return {
      archived: false,
      firstAsk: "",
      holds: { apps: [], files: [], sites: [] },
      id: ChatIdSchema.parse("2026-11-09-water-the-beans"),
      lastUserMessageAt: 0,
      messageCount: 0,
      sessionId: StoreId.newSessionId(),
      starred: false,
      status: "idle",
      title: "Untitled chat",
      titleByApp: true,
      unread: false,
      unreadByUser: false,
      working: false,
      ...overrides,
    };
  }
  type Sent = Parameters<typeof chatAsSent>[1];
  const SENT: Sent = {
    project: "garden",
    words: "Water the beans\nTwice a day",
  };

  it.each<[string, Partial<Chat>, Sent, Partial<Chat>]>([
    [
      "a chat made with nothing in it yet",
      {},
      SENT,
      { project: "garden", title: "Water the beans" },
    ],
    [
      "one sent under no project",
      {},
      { project: undefined, words: SENT.words },
      { title: "Water the beans" },
    ],
    [
      "one its record has filed already",
      { project: "kitchen" },
      SENT,
      { project: "kitchen", title: "Water the beans" },
    ],
    [
      "one whose message has landed",
      { firstAsk: "Water the beans", title: "Bean watering" },
      SENT,
      { title: "Bean watering" },
    ],
  ])("%s", (_label, record, sent, shown) => {
    const head = chatAsSent(started(record), sent);
    expect({ project: head.project, title: head.title }).toEqual({
      project: undefined,
      ...shown,
    });
  });
});

describe("the search field's words in each place", () => {
  it("names the place in the placeholder, and says the one line for a search that finds nothing", () => {
    expect(
      [
        NO_FILTERS,
        { ...NO_FILTERS, place: "drafts" as const },
        { ...NO_FILTERS, place: "archived" as const },
      ].map((filters) => [
        searchPlaceholderFor(filters),
        emptyLineFor({ ...filters, search: "zzq" }, 3),
      ]),
    ).toMatchInlineSnapshot(`
      [
        [
          "Search chats",
          "No results for “zzq”",
        ],
        [
          "Search drafts",
          "No results for “zzq”",
        ],
        [
          "Search archived chats",
          "No results for “zzq”",
        ],
      ]
    `);
  });
});
