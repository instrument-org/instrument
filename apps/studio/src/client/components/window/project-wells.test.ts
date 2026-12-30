import { describe, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

import {
  applyProjectWellCommand,
  keptProjectWellsOf,
  type ProjectWell,
  projectWellCommand,
} from "@/shared/project-wells";

import { type Project } from "./chats";
import {
  groupsAround,
  groupsElsewhereByProject,
  groupsInSidebarOrder,
  projectReadAs,
  rowShownProject,
  seededWellIds,
  sidebarRows,
  unpinnedWellsAfter,
} from "./project-wells";
import { type TabGroup } from "./tab-groups";

const project = (id: string, more: Partial<Project> = {}): Project => ({
  created: new Date(0),
  id,
  name: id,
  ...more,
});

const PROJECTS = [
  project("travel"),
  project("garden"),
  project("plans"),
  project("old", { retired: true }),
  // The second id a 2.x build gave Travel's folder, folded into it.
  project("travel-2", { aliasOf: "travel", name: "travel", retired: true }),
];

const group = (
  id: string,
  more: Pick<TabGroup, "need" | "project"> & { pinned?: boolean } = {},
): TabGroup => ({
  group: id,
  kind: "tabs",
  ...(more.need === undefined ? {} : { need: more.need }),
  pinned: more.pinned === true,
  ...(more.project === undefined ? {} : { project: more.project }),
  title: id,
});

describe("the wells' changes", () => {
  const wells: ProjectWell[] = [{ id: "a" }, { folded: true, id: "b" }];
  it.each([
    [
      "seeds a computer with none",
      null,
      projectWellCommand("seed", { ids: ["a", "b", "a"] }),
      [{ id: "a" }, { id: "b" }],
    ],
    [
      "seeds nothing over what is kept",
      wells,
      projectWellCommand("seed", { ids: ["c"] }),
      wells,
    ],
    [
      "pins at the end",
      wells,
      projectWellCommand("pin", { id: "c" }),
      [...wells, { id: "c" }],
    ],
    [
      "pins a pinned one nowhere new",
      wells,
      projectWellCommand("pin", { id: "a" }),
      wells,
    ],
    [
      "unpins",
      wells,
      projectWellCommand("unpin", { id: "a" }),
      [{ folded: true, id: "b" }],
    ],
    [
      "folds",
      wells,
      projectWellCommand("fold", { folded: true, id: "a" }),
      [
        { folded: true, id: "a" },
        { folded: true, id: "b" },
      ],
    ],
    [
      "unfolds",
      wells,
      projectWellCommand("fold", { folded: false, id: "b" }),
      [{ id: "a" }, { id: "b" }],
    ],
    [
      "moves in front of another",
      wells,
      projectWellCommand("move", { before: "a", id: "b" }),
      [{ folded: true, id: "b" }, { id: "a" }],
    ],
    [
      "moves to the end",
      wells,
      projectWellCommand("move", { id: "a" }),
      [{ folded: true, id: "b" }, { id: "a" }],
    ],
  ])("%s", (_, before, command, after) => {
    expect(applyProjectWellCommand(before, command)).toEqual(after);
  });

  it("answers the very list for a change that changes nothing", () => {
    expect(
      applyProjectWellCommand(
        wells,
        projectWellCommand("move", { before: "b", id: "a" }),
      ),
    ).toBe(wells);
  });

  it("reads what was kept, leaving out what is not a well", () => {
    expect(
      keptProjectWellsOf([{ id: "a", later: 1 }, { id: 2 }, "b", { id: "a" }]),
    ).toEqual([{ id: "a", later: 1 }]);
    expect(keptProjectWellsOf({ id: "a" })).toBeUndefined();
  });
});

describe("a computer's first wells", () => {
  it("are the projects whose chats moved last, a folded-in id counting for its project, then the newest made", () => {
    const projects = [
      ...PROJECTS,
      ...["a", "b", "c", "d"].map((id, at) =>
        project(id, { created: new Date(at + 1) }),
      ),
    ];
    expect(
      seededWellIds(projects, [
        { lastUserMessageAt: 5, project: "garden" },
        { lastUserMessageAt: 9, project: "travel-2" },
        { lastUserMessageAt: 20, project: "old" },
        { lastUserMessageAt: 30 },
      ]),
    ).toEqual(["travel", "garden", "d", "c", "b"]);
  });
});

describe("a group's project", () => {
  it.each([
    ["travel", "travel"],
    ["travel-2", "travel"],
    ["old", "old"],
    ["gone", "gone"],
  ])("reads %s as %s", (id, read) => {
    expect(projectReadAs(id, PROJECTS)).toBe(read);
  });
});

describe("the sidebar's rows", () => {
  const open = [
    group("pin", { pinned: true, project: "travel" }),
    group("t1", { project: "travel" }),
    group("loose"),
    group("g1", { project: "garden" }),
    group("t2", { project: "travel-2" }),
    group("retired", { project: "old" }),
    group("gone", { project: "gone" }),
  ];
  const shown: Record<string, number> = { t1: 1, t2: 2 };
  const rows = (
    wells: null | ProjectWell[],
    groupUp?: string,
    unpinnedWells: ProjectWell[] = [],
  ) => {
    const made = sidebarRows({
      groupUp,
      open,
      projects: PROJECTS,
      shownAt: (each) => shown[each],
      unpinnedWells,
      wells,
    });
    const ids = (entries: TabGroup[]) => entries.map((entry) => entry.group);
    return {
      loose: made.loose.map((item) =>
        item.kind === "group"
          ? item.entry.group
          : `${item.well.project.id}: ${ids(item.well.shown).join(" ")}`,
      ),
      order: made.order,
      pinned: ids(made.pinned),
      wells: made.wells.map((well) => ({
        groups: ids(well.groups),
        id: well.project.id,
        shown: ids(well.shown),
        standsFor: well.standsFor,
      })),
    };
  };

  it("lists every unpinned group loose before any well is seeded", () => {
    expect(rows(null)).toEqual({
      loose: ["t1", "loose", "g1", "t2", "retired", "gone"],
      order: ["pin", "t1", "loose", "g1", "t2", "retired", "gone"],
      pinned: ["pin"],
      wells: [],
    });
  });

  it("puts a well's groups in it, a folded-in id's too, and leaves out a well no project in use has", () => {
    expect(
      rows([
        { id: "travel" },
        { id: "old" },
        { id: "gone" },
        { id: "travel-2" },
      ]),
    ).toEqual({
      loose: ["loose", "g1", "retired", "gone"],
      order: ["t1", "t2", "pin", "loose", "g1", "retired", "gone"],
      pinned: ["pin"],
      wells: [
        {
          groups: ["t1", "t2"],
          id: "travel",
          shown: ["t1", "t2"],
          standsFor: undefined,
        },
      ],
    });
  });

  it("counts a folded well once, for the group shown last in it", () => {
    expect(
      rows([{ folded: true, id: "travel" }, { id: "garden" }]),
    ).toMatchObject({
      order: ["t2", "g1", "pin", "loose", "retired", "gone"],
      wells: [
        { id: "travel", shown: [], standsFor: "t2" },
        { id: "garden", shown: ["g1"], standsFor: undefined },
      ],
    });
  });

  it("shows the group up in a folded well, which counts in its place", () => {
    expect(rows([{ folded: true, id: "travel" }], "t1")).toMatchObject({
      order: ["t1", "pin", "loose", "g1", "retired", "gone"],
      wells: [{ id: "travel", shown: ["t1"], standsFor: undefined }],
    });
  });

  it("keeps the groups with something for the person out of a folded well, beside the one up", () => {
    const made = sidebarRows({
      groupUp: "t3",
      open: [
        group("t1", { need: "asking", project: "travel" }),
        group("t2", { project: "travel" }),
        group("t3", { project: "travel" }),
        group("t4", { need: "unread", project: "travel" }),
      ],
      projects: PROJECTS,
      shownAt: () => undefined,
      wells: [{ folded: true, id: "travel" }],
    });
    expect(made.order).toEqual(["t1", "t3", "t4"]);
    expect(made.wells[0]?.shown.map((entry) => entry.group)).toEqual(
      made.order,
    );
    expect(made.wells[0]?.groups).toHaveLength(4);
    expect(made.wells[0]?.standsFor).toBeUndefined();
  });

  it("counts a folded well with no groups not at all", () => {
    expect(rows([{ folded: true, id: "plans" }]).order).toEqual(
      rows(null).order,
    );
  });

  it("puts an unpinned well's groups together under New, where its first group is listed", () => {
    expect(rows([{ id: "garden" }], undefined, [{ id: "travel" }])).toEqual({
      loose: ["travel: t1 t2", "loose", "retired", "gone"],
      order: ["g1", "pin", "t1", "t2", "loose", "retired", "gone"],
      pinned: ["pin"],
      wells: [
        {
          groups: ["g1"],
          id: "garden",
          shown: ["g1"],
          standsFor: undefined,
        },
      ],
    });
  });

  it("counts a folded unpinned well once, and draws one for a project pinned again as its well", () => {
    expect(
      rows(null, undefined, [{ folded: true, id: "travel" }]),
    ).toMatchObject({
      loose: ["travel: ", "loose", "g1", "retired", "gone"],
      order: ["pin", "t2", "loose", "g1", "retired", "gone"],
    });
    expect(
      rows([{ id: "travel" }], undefined, [{ id: "travel" }]).loose,
    ).toEqual(["loose", "g1", "retired", "gone"]);
  });
});

// Close Other Tab Groups, Above and Below, from the sidebar's row and ⌘K.
describe("a project's tab groups in other windows", () => {
  /** What is counted for each project, with Travel and Garden pinned here and Plans an unpinned well. */
  const counted = (elsewhere: TabGroup[], windows: string[][]) =>
    Object.fromEntries(
      groupsElsewhereByProject({
        elsewhere,
        projects: PROJECTS,
        unpinnedWells: [{ id: "plans" }],
        wells: [{ id: "travel" }, { folded: true, id: "garden" }],
        windows,
      }),
    );

  it("are those its well would have here, never one pinned on its own", () => {
    expect(
      counted(
        [
          group("beds", { project: "garden" }),
          group("seeds", { project: "garden" }),
          group("ferry", { project: "travel-2" }),
          group("hotel", { pinned: true, project: "travel" }),
          group("budget", { project: "plans" }),
          group("recipes"),
        ],
        [["beds", "seeds", "ferry", "hotel", "budget", "recipes"]],
      ),
    ).toEqual({
      garden: { groups: new Set(["beds", "seeds"]), windows: 1 },
      plans: { groups: new Set(["budget"]), windows: 1 },
      travel: { groups: new Set(["ferry"]), windows: 1 },
    });
  });

  it("are counted once each, with how many windows have one", () => {
    // Beds is moving from one window to the other, so both list it.
    expect(
      counted(
        ["beds", "beds", "seeds"].map((id) => group(id, { project: "garden" })),
        [["beds"], ["beds", "seeds"], ["recipes"]],
      ),
    ).toEqual({ garden: { groups: new Set(["beds", "seeds"]), windows: 2 } });
  });
});

describe("the groups a row's menu closes around it", () => {
  const open = [
    group("pin", { pinned: true }),
    group("t1", { project: "travel" }),
    group("loose"),
    group("g1", { project: "garden" }),
    group("t2", { project: "travel" }),
    group("retired", { project: "old" }),
    group("gone"),
    group("g2", { project: "garden" }),
  ];
  const around = (at: string, travel: ProjectWell = { id: "travel" }) =>
    groupsAround(
      at,
      sidebarRows({
        groupUp: "t1",
        open,
        projects: PROJECTS,
        shownAt: () => undefined,
        unpinnedWells: [{ id: "garden" }],
        wells: [travel],
      }),
    );

  it.each([
    ["a pinned well's row, within its well", "t1", [], ["t2"], ["t2"]],
    [
      "a loose row, past every well",
      "loose",
      [],
      ["retired", "gone"],
      ["retired", "gone"],
    ],
    [
      "a loose row between others",
      "retired",
      ["loose"],
      ["gone"],
      ["loose", "gone"],
    ],
    ["an unpinned well's row, within its well", "g2", ["g1"], [], ["g1"]],
    ["a pinned row, none", "pin", [], [], []],
    ["a group with no row, none", "missing", [], [], []],
  ])("closes around %s", (_case, at, above, below, others) => {
    expect(around(at)).toEqual({ above, below, others });
  });

  it("closes a folded well's hidden rows as others, never above or below", () => {
    expect(around("t1", { folded: true, id: "travel" })).toEqual({
      above: [],
      below: [],
      others: ["t2"],
    });
  });
});

// A tab's Move to Tab Group list.
describe("every group in the sidebar's order", () => {
  it("lists the wells' groups, a folded well's too, then the pinned rows, then the rows under New with an unpinned well's groups where it stands", () => {
    const listed = groupsInSidebarOrder(
      sidebarRows({
        groupUp: undefined,
        open: [
          group("pin", { pinned: true }),
          group("t1", { project: "travel" }),
          group("loose"),
          group("g1", { project: "garden" }),
          group("p1", { project: "plans" }),
          group("t2", { project: "travel" }),
          group("gone"),
          group("g2", { project: "garden" }),
        ],
        projects: PROJECTS,
        shownAt: () => undefined,
        unpinnedWells: [{ id: "garden" }],
        wells: [{ id: "plans" }, { folded: true, id: "travel" }],
      }),
    );
    expect(listed.map((entry) => entry.group)).toEqual([
      "p1",
      "t1",
      "t2",
      "pin",
      "loose",
      "g1",
      "g2",
      "gone",
    ]);
  });
});

describe("a window's unpinned wells", () => {
  const open = [
    group("loose"),
    group("t1", { project: "travel" }),
    group("g1", { project: "garden" }),
    group("t2", { project: "travel-2" }),
    group("pin", { pinned: true, project: "plans" }),
  ];
  const after = (
    was: ProjectWell[],
    now: ProjectWell[],
    kept: ProjectWell[] = [],
    groups: TabGroup[] = open,
  ) => unpinnedWellsAfter({ kept, now, open: groups, projects: PROJECTS, was });

  it("keeps one for a project unpinned with groups here, which go to the top", () => {
    expect(
      after([{ id: "travel" }, { id: "garden" }], [{ id: "garden" }]),
    ).toEqual({
      toTop: ["t1", "t2"],
      wells: [{ id: "travel" }],
    });
  });

  it("keeps none for a project unpinned with no group here, or only a pinned one", () => {
    expect(after([{ id: "plans" }], [])).toEqual({ toTop: [], wells: [] });
  });

  it("lets one go once the project is pinned again or its last group here closes", () => {
    const kept = [{ folded: true, id: "travel" }];
    expect(after([], [{ id: "travel" }], kept).wells).toEqual([]);
    expect(
      after([], [], kept, [group("loose"), group("g1", { project: "garden" })])
        .wells,
    ).toEqual([]);
  });

  it("answers the very list kept when nothing changes", () => {
    const kept = [{ folded: true, id: "travel" }];
    expect(after([], [], kept).wells).toBe(kept);
  });
});

describe("rowShownProject", () => {
  const chatIn = (filed?: string): TabGroup => ({
    // Only the project of the chat is read.
    chat: (filed === undefined ? {} : { project: filed }) as Extract<
      TabGroup,
      { kind: "chat" }
    >["chat"],
    group: "g",
    kind: "chat",
    pinned: false,
    title: "g",
  });

  it.each([
    [
      "a loose chat filed under a project",
      chatIn("garden"),
      undefined,
      "garden",
    ],
    ["a chat in its own project's well", chatIn("garden"), "garden", undefined],
    ["a chat in another project's well", chatIn("garden"), "travel", "garden"],
    [
      "a chat under a folded-in id in its well",
      chatIn("travel-2"),
      "travel",
      undefined,
    ],
    [
      "a loose chat under a folded-in id",
      chatIn("travel-2"),
      undefined,
      "travel",
    ],
    ["a chat under a deleted project", chatIn("old"), undefined, undefined],
    ["a chat with no project", chatIn(), undefined, undefined],
    [
      "a group of pages",
      group("pages", { project: "garden" }),
      undefined,
      undefined,
    ],
  ])("reads which project to name for %s", (_, entry, well, shownProject) => {
    expect(rowShownProject(entry, well, PROJECTS)?.id).toBe(shownProject);
  });
});
