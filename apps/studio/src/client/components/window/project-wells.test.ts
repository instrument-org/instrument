import { describe, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", () => ({ rpcClient: {} }));

import {
  applyProjectWellCommand,
  keptProjectWellsOf,
  type ProjectWell,
  projectWellCommand,
} from "@/shared/project-wells";

import { type Project } from "./chats";
import {
  projectReadAs,
  rowBadge,
  seededWellIds,
  sidebarRows,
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
  more: { pinned?: boolean; project?: string } = {},
): TabGroup => ({
  group: id,
  kind: "tabs",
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
  const rows = (wells: null | ProjectWell[], groupUp?: string) => {
    const made = sidebarRows({
      groupUp,
      open,
      projects: PROJECTS,
      shownAt: (each) => shown[each],
      wells,
    });
    const ids = (entries: TabGroup[]) => entries.map((entry) => entry.group);
    return {
      loose: ids(made.loose),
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
      order: ["pin", "t1", "t2", "loose", "g1", "retired", "gone"],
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
      order: ["pin", "t2", "g1", "loose", "retired", "gone"],
      wells: [
        { id: "travel", shown: [], standsFor: "t2" },
        { id: "garden", shown: ["g1"], standsFor: undefined },
      ],
    });
  });

  it("shows the group up in a folded well, which counts in its place", () => {
    expect(rows([{ folded: true, id: "travel" }], "t1")).toMatchObject({
      order: ["pin", "t1", "loose", "g1", "retired", "gone"],
      wells: [{ id: "travel", shown: ["t1"], standsFor: undefined }],
    });
  });

  it("counts a folded well with no groups not at all", () => {
    expect(rows([{ folded: true, id: "plans" }]).order).toEqual(
      rows(null).order,
    );
  });
});

describe("rowBadge", () => {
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
  ])("badges %s", (_, entry, well, badge) => {
    expect(rowBadge(entry, well, PROJECTS)?.id).toBe(badge);
  });
});
