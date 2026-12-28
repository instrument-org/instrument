import { foldWords, MATCH_STEPS } from "@/shared/name-match";
import { describe, expect, it } from "vitest";

import {
  bestMatches,
  findNamed,
  type Named,
  rangesOf,
  usageOf,
} from "./name-search";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1000 * DAY_MS;

const named = (
  id: string,
  name: string,
  rest: Partial<Named<null>> = {},
): Named<null> => ({ id, name, value: null, ...rest });

const FOLDERS = [
  named("folder:wireframes", "wireframes", { pinned: true }),
  named("folder:downloads", "Downloads", { pinned: true }),
];
const CHATS = [
  named("chat:review", "Review the wireframes", {
    use: usageOf({ at: NOW }, NOW),
  }),
  named("chat:kit", "Wireframe kit ideas", {
    use: usageOf({ at: NOW - DAY_MS }, NOW),
  }),
  named("chat:new", "New wireframes for the phone", {
    use: usageOf({ at: NOW - 2 * DAY_MS }, NOW),
  }),
];

/** The menu's results for words, as their ids. */
function best(
  typed: string,
  kinds: Named<null>[][],
  {
    limit = 9,
    remembered = [],
  }: { limit?: number; remembered?: string[] } = {},
) {
  return bestMatches({
    kinds: kinds.map((entries) => ({
      found: findNamed(entries, foldWords(typed)),
    })),
    limit,
    remembered,
  }).map(({ entry }) => entry.id);
}

const KINDS = [FOLDERS, CHATS];

describe("how much something is used", () => {
  it("halves for every week since it was last opened", () => {
    expect(usageOf({ at: NOW }, NOW)).toBe(1);
    expect(usageOf({ at: NOW - 7 * DAY_MS }, NOW)).toBe(0.5);
    expect(usageOf({ at: NOW - 14 * DAY_MS, count: 8 }, NOW)).toBe(2);
  });

  it("is nothing for what was never opened", () => {
    expect(usageOf({ at: 0, count: 3 }, NOW)).toBe(0);
  });
});

describe("the command menu's results", () => {
  it("start with a pinned folder the words start, over chats that contain them", () => {
    expect(best("wire", KINDS)).toMatchInlineSnapshot(`
      [
        "folder:wireframes",
        "chat:kit",
        "chat:review",
        "chat:new",
      ]
    `);
  });

  it("start with a pinned name the words start over an unpinned one they are", () => {
    expect(best("wire", [FOLDERS, [named("chat:wire", "Wire")]])[0]).toBe(
      "folder:wireframes",
    );
  });

  it("go by how well they match, and ties as the kinds were given", () => {
    const kinds = [
      [named("file:notes", "meeting-notes.md")],
      [named("chat:notes", "Notes for the board")],
      [named("page:keynotes", "Keynotes of the year")],
      [named("command:notes", "Notes"), named("command:board", "Board notes")],
    ];
    // The words exactly, then started by them, then with a word they start,
    // the commands first for their better best match, then only containing them.
    expect(best("notes", kinds)).toMatchInlineSnapshot(`
      [
        "command:notes",
        "chat:notes",
        "command:board",
        "file:notes",
        "page:keynotes",
      ]
    `);
  });

  it("start with the remembered pick while the words still find it", () => {
    expect(best("wire", KINDS, { remembered: ["chat:new"] })).toEqual([
      "chat:new",
      "folder:wireframes",
      "chat:kit",
      "chat:review",
    ]);
    expect(best("down", KINDS, { remembered: ["chat:new"] })).toEqual([
      "folder:downloads",
    ]);
  });
});

describe("a thing with a second name", () => {
  const page = named("page:pulls", "Pull requests", {
    also: { name: "github.com/acme/app/pulls" },
  });
  const tab = named("settings-apps", "Apps", {
    also: { atBest: MATCH_STEPS.inside, name: "Settings" },
  });

  it("is found by the better of the two, and draws only what its shown name matched", () => {
    const words = foldWords("git");
    const [found] = findNamed([page], words);
    expect(found?.step).toBe(MATCH_STEPS.startsName);
    expect(found && rangesOf(found, words)).toBeNull();

    const title = foldWords("pull");
    const [byTitle] = findNamed([page], title);
    expect(byTitle && rangesOf(byTitle, title)).toEqual([0, 4]);
  });

  it("counts for no more than its second name is worth", () => {
    const words = foldWords("settings");
    expect(
      findNamed([tab, named("settings", "Settings")], words).map(
        (found) => `${found.entry.id} ${found.step}`,
      ),
    ).toEqual(["settings 0", `settings-apps ${MATCH_STEPS.inside}`]);
  });
});

describe("one wrong letter", () => {
  it("finds a name only when asked to", () => {
    const words = foldWords("wirefarmes");
    expect(findNamed(FOLDERS, words)).toEqual([]);
    expect(
      findNamed(FOLDERS, words, true).map(
        (found) => `${found.entry.id} ${found.step}`,
      ),
    ).toEqual([`folder:wireframes ${MATCH_STEPS.wrongLetter}`]);
  });
});

describe("what is open", () => {
  const GROUPS = [named("group:reading", "Reading list", { open: true })];
  const READ_CHATS = [
    named("chat:receipts", "Read receipts", {
      use: usageOf({ at: NOW }, NOW),
    }),
  ];

  it("goes over a closed one the words find as well, however much more that one is used", () => {
    expect(best("rea", [READ_CHATS, GROUPS])[0]).toBe("group:reading");
  });

  it("goes first when the words start a later word of its name", () => {
    expect(
      best("list", [
        [named("file:list", "Shopping list", { pinned: true })],
        GROUPS,
      ])[0],
    ).toBe("group:reading");
  });
});

describe("a chat's text", () => {
  const ASKED = [
    named("chat:market", "Farmers market plan", {
      text: "Find a stall for the heirloom tomatoes",
    }),
    named("chat:tomato", "Tomato sauce", {}),
  ];

  it("finds it when every word is in the text, under one whose name the words find", () => {
    expect(
      findNamed(ASKED, foldWords("tomato")).map((found) => [
        found.entry.id,
        found.step,
      ]),
    ).toEqual([
      ["chat:tomato", MATCH_STEPS.startsName],
      ["chat:market", MATCH_STEPS.inside],
    ]);
  });

  it("finds it by a word of its name beside one of its text", () => {
    expect(
      findNamed(ASKED, foldWords("market heirloom")).map(
        (found) => found.entry.id,
      ),
    ).toEqual(["chat:market"]);
  });

  it("does not find it when a word is missing from the text", () => {
    expect(findNamed(ASKED, foldWords("heirloom peppers"))).toEqual([]);
  });

  it("does not find it by letters inside a word", () => {
    expect(findNamed(ASKED, foldWords("loom"))).toEqual([]);
  });

  it("does not find it by the leading letters of its words", () => {
    expect(findNamed(ASKED, foldWords("fas"))).toEqual([]);
  });
});

describe("a thing with a place", () => {
  const FILES = [
    named("file:sidebar", "2026-11-27-sidebar-row.html", {
      place: "wireframes",
    }),
    named("file:menu", "2026-11-28-menu.html", { place: "wireframes" }),
  ];

  it("is found by words that are partly in its name and partly in its place", () => {
    const words = foldWords("wireframes side");
    const found = findNamed(FILES, words);
    expect(found.map((each) => each.entry.id)).toEqual(["file:sidebar"]);
    expect(found[0] && rangesOf(found[0], words)).toEqual([11, 15]);
  });

  it("is not found by its place alone", () => {
    expect(findNamed(FILES, foldWords("wireframes"))).toEqual([]);
  });
});

describe("entries of one row", () => {
  it("are listed once, as the best the words found", () => {
    const GROUP = [
      named("group:market", "Market notes", { row: "group:market" }),
      named("tab:stalls", "Market stalls", { row: "group:market" }),
      named("tab:prices", "Market prices", {
        row: "group:market",
        use: usageOf({ at: NOW }, NOW),
      }),
    ];
    expect(
      findNamed(GROUP, foldWords("market")).map((found) => found.entry.id),
    ).toEqual(["tab:prices"]);
  });
});

describe("the best matches", () => {
  const chats = ["a", "b", "c", "d", "e", "f"].map((letter) =>
    named(`chat:${letter}`, `Plan ${letter}`),
  );

  it("take two of a kind before the rest of it, each in its place by how well it matches", () => {
    expect(
      best(
        "plan",
        [
          chats,
          [named("file:garden", "garden-plan.pdf")],
          [named("page:planet", "Planet guide")],
        ],
        { limit: 5 },
      ),
    ).toEqual(["chat:a", "chat:b", "chat:c", "page:planet", "file:garden"]);
  });

  it("take every kind's best before a second as good", () => {
    expect(
      best(
        "new",
        [
          [named("file:a", "New lease.pdf"), named("file:b", "New menu.pdf")],
          [named("chat:a", "New roof"), named("chat:b", "New sofa")],
          [named("command:tab", "New Tab")],
        ],
        { limit: 4, remembered: ["file:b"] },
      ),
    ).toEqual(["file:b", "file:a", "chat:a", "command:tab"]);
  });

  it("give the room left to the best of the rest", () => {
    expect(best("plan", [chats], { limit: 5 })).toEqual([
      "chat:a",
      "chat:b",
      "chat:c",
      "chat:d",
      "chat:e",
    ]);
  });

  it("start with the remembered pick, listed once", () => {
    expect(best("plan", [chats], { limit: 3, remembered: ["chat:f"] })).toEqual(
      ["chat:f", "chat:a", "chat:b"],
    );
  });
});
