// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { ariaSnapshot } from "@/tests/aria-snapshot";
import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { draftsAtom } from "@/client/drafts/store";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { chatListOptions } from "./chat-list-query";
import { type Chat, type Project } from "./chats";
import { groupChordLabel, sidebarRowOrderAtom } from "./held-chord-hints";
import {
  projectWellsAtom,
  seedProjectWellsAtom,
  unpinnedWellsAtom,
} from "./project-wells";
import { runWindowCommand } from "./use-window-commands";
import {
  groupOnScreenAtom,
  seedWindowTabsAtom,
  windowTabsAtom,
} from "./window-tabs";

const TRAVEL: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  id: "travel",
  name: "Travel",
};
const GARDEN: Project = { created: new Date(2), id: "garden", name: "Garden" };

/** The window with Travel and Garden, the wells as `wells` keeps them. */
async function withProjects(wells: Parameters<typeof seedWells>[0]) {
  await renderAppWindow();
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    TRAVEL,
    GARDEN,
  ]);
  seedWells(wells);
  await settled();
}

function seedWells(wells: null | { folded?: boolean; id: string }[]) {
  getDefaultStore().set(seedProjectWellsAtom, wells);
}

/** The group up, by its key. */
function up() {
  return getDefaultStore().get(groupOnScreenAtom);
}

/** The project a group's row is in. */
function projectOf(group: string | undefined) {
  return group === undefined
    ? undefined
    : getDefaultStore().get(windowTabsAtom).groups?.[group]?.project;
}

/** The groups whose rows a well shows, by key. */
function rowsIn(well: string) {
  return [
    ...document.querySelectorAll<HTMLElement>(
      `[data-well="${well}"] [data-group-row]`,
    ),
  ].map((row) => row.dataset.groupRow);
}

/** The groups whose rows stand loose, outside every well. */
function looseRows() {
  return [...document.querySelectorAll<HTMLElement>("[data-group-row]")]
    .filter(
      (row) =>
        row.closest("[data-well]") === null &&
        row.closest("[data-unpinned-well]") === null,
    )
    .map((row) => row.dataset.groupRow);
}

/** The groups whose rows the well of an unpinned project shows, by key. */
function rowsInUnpinned(well: string) {
  return [
    ...document.querySelectorAll<HTMLElement>(
      `[data-unpinned-well="${well}"] [data-group-row]`,
    ),
  ].map((row) => row.dataset.groupRow);
}

/** What the list shows under New, in order: each row's group, or an unpinned well's project. */
function underNew() {
  const items = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-group-list] > [data-drop-item]",
    ),
  ];
  const at = items.findIndex((item) => item.dataset.dropItem === ":new");
  return items
    .slice(at + 1)
    .map((item) => item.dataset.dropItem?.replace(/^(row|unpinned):/, ""));
}

async function unpinTravel() {
  await userEvent.click(
    page.getByRole("button", { name: "Unpin “Travel” from Sidebar" }),
  );
  await settled();
}

/** The name on Travel's well, which folds it, and not a row of Travel's page, which is named for it too. */
function travelHead() {
  return page
    .getByRole("navigation", { name: "Tab groups" })
    .getByRole("button", { exact: true, name: /^Travel(?! tab group$)/ });
}

/** A group made from a well's +, in that well, and the window up on it. */
async function newIn(project: Project) {
  await userEvent.click(
    page.getByRole("button", { name: `New chat in “${project.name}”` }),
  );
  await settled();
  return up();
}

it("draws the wells kept, in their order, each with this window's groups in it", async () => {
  await withProjects([{ id: "garden" }, { id: "travel" }]);
  const first = looseRows();
  const trip = await newIn(TRAVEL);
  runWindowCommand("newChat");
  await settled();
  const loose = up();

  expect(
    [...document.querySelectorAll<HTMLElement>("[data-well]")].map(
      (well) => well.dataset.well,
    ),
  ).toEqual(["garden", "travel"]);
  expect(rowsIn("travel")).toEqual([trip]);
  expect(rowsIn("garden")).toEqual([]);
  expect(looseRows()).toEqual([loose, ...first]);
});

it("folds a well by its name, counting its groups, and unfolds it again", async () => {
  await withProjects([{ id: "travel" }]);
  const trip = await newIn(TRAVEL);
  runWindowCommand("newChat");
  await settled();
  const name = travelHead();

  await userEvent.click(name);
  await settled();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { folded: true, id: "travel" },
  ]);
  await expect.element(name).toHaveAttribute("aria-expanded", "false");
  await expect.element(name).toMatchTextContent("Travel1");
  expect(rowsIn("travel")).toEqual([]);

  await userEvent.click(name);
  await settled();
  expect(rowsIn("travel")).toEqual([trip]);
});

it("folds away every row of the well it is in, the group up included", async () => {
  await withProjects([{ id: "travel" }]);
  const first = await newIn(TRAVEL);
  const second = await newIn(TRAVEL);
  expect(rowsIn("travel")).toEqual([second, first]);

  await userEvent.click(travelHead());
  await settled();
  expect(up()).toBe(second);
  expect(rowsIn("travel")).toEqual([]);

  await userEvent.click(travelHead());
  await settled();
  expect(rowsIn("travel")).toEqual([second, first]);
});

it("shows the group up in a folded well under its head", async () => {
  await withProjects([{ folded: true, id: "travel" }]);
  const trip = await newIn(TRAVEL);
  expect(rowsIn("travel")).toEqual([trip]);
});

it("keeps a group with a chat asking out of a folded well, and once answered until another group is up", async () => {
  await withProjects([{ id: "travel" }]);
  await newIn(TRAVEL);
  const id = ChatIdSchema.parse("2026-12-02-lisbon");
  const say = async (change: Partial<Chat>) => {
    sharedQueryClient.setQueryData(chatListOptions().queryKey, [
      {
        archived: false,
        firstAsk: "",
        holds: { apps: [], files: [], sites: [] },
        id,
        lastUserMessageAt: 0,
        messageCount: 0,
        sessionId: StoreId.newSessionId(),
        starred: false,
        status: "idle",
        title: "Lisbon",
        titleByApp: true,
        unread: false,
        unreadByUser: false,
        working: false,
        ...change,
      },
    ]);
    await settled();
  };
  await say({});
  window.__studioDrive?.goto(`/chats/${id}`);
  await settled();
  const asking = up();
  await userEvent.click(
    page.elementLocator(
      document.querySelector(`[data-group-row="${asking}"]`) ?? document.body,
    ),
    { button: "right" },
  );
  await userEvent.click(
    page.getByRole("menuitem", { name: "Move to Project" }),
  );
  await userEvent.click(
    page
      .getByRole("menu")
      .last()
      .getByRole("menuitem", { name: /Travel$/ }),
  );
  await settled();
  expect(rowsIn("travel")).toHaveLength(2);

  // Folded with the group up, which goes away with the rest until it asks.
  await userEvent.click(travelHead());
  await settled();
  expect(rowsIn("travel")).toEqual([]);
  await say({ status: "waiting" });
  expect(rowsIn("travel")).toEqual([asking]);
  await expect.element(travelHead()).toMatchTextContent("Travel2");
  await say({ status: "working", working: true });
  expect(rowsIn("travel")).toEqual([asking]);

  runWindowCommand("newChat");
  await settled();
  await expect.poll(() => rowsIn("travel")).toEqual([]);
  await say({ status: "failed" });
  expect(rowsIn("travel")).toEqual([asking]);
});

it("numbers the rows it shows, a folded well's head standing for the group last up in it", async () => {
  await withProjects([{ id: "travel" }]);
  const initial = looseRows();
  const first = await newIn(TRAVEL);
  const second = await newIn(TRAVEL);
  runWindowCommand("newChat");
  await settled();
  const loose = up();
  expect(getDefaultStore().get(sidebarRowOrderAtom)).toEqual([
    second,
    first,
    loose,
    ...initial,
  ]);

  await userEvent.click(travelHead());
  await settled();
  expect(getDefaultStore().get(sidebarRowOrderAtom)).toEqual([
    second,
    loose,
    ...initial,
  ]);

  await userEvent.keyboard("{Control>}");
  // The folded well's head wears the first number.
  await expect
    .poll(
      () =>
        document.querySelector(
          "[data-well='travel'] [data-well-head] [data-chord-hint]",
        )?.textContent,
    )
    .toBe(groupChordLabel(1));
  await userEvent.keyboard("{/Control}");
});

it("lists the pinned groups under the wells, and numbers them there", async () => {
  await withProjects([{ id: "travel" }]);
  const initial = looseRows();
  runWindowCommand("newChat");
  await settled();
  const first = up();
  const second = await newIn(TRAVEL);
  const row = document.querySelector(`[data-group-row="${first}"]`);
  if (!row) {
    throw new Error("the first group has no row");
  }
  await userEvent.click(page.elementLocator(row), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Pin Tab Group" }));
  await settled();

  expect(rowsIn("travel")).toEqual([second]);
  expect(looseRows()).toEqual([first, ...initial]);
  const pinned = document.querySelector(`[data-group-row="${first}"]`);
  expect(
    pinned &&
      document
        .querySelector("[data-well='travel']")
        ?.compareDocumentPosition(pinned),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(getDefaultStore().get(sidebarRowOrderAtom)).toEqual([
    second,
    first,
    ...initial,
  ]);
});

it("heads the pinned groups with Pinned while there are any, under the Projects row and its wells", async () => {
  await withProjects([{ id: "travel" }]);
  await newIn(TRAVEL);
  const list = () =>
    ariaSnapshot(
      page.elementLocator(
        document.querySelector("[data-group-list]") ?? document.body,
      ),
    );
  const pinnedHeading = page.getByRole("heading", {
    exact: true,
    name: "Pinned",
  });
  await expect.element(pinnedHeading).not.toBeInTheDocument();

  const row = document.querySelector(`[data-group-row="${looseRows()[0]}"]`);
  if (!row) {
    throw new Error("no loose row");
  }
  await userEvent.click(page.elementLocator(row), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Pin Tab Group" }));
  await settled();

  expect(await list()).toMatchInlineSnapshot(`
    "- region "Projects":
      - heading "Projects" [level=2]:
        - button "Projects"
      - button "New project"
    - button "Travel" [expanded]
    - button "New chat in “Travel”"
    - button "Unpin “Travel” from Sidebar"
    - button "Travel tab group": New Tab
    - heading "Pinned" [level=2]
    - button "New Tab tab group":
      - text: New Tab
      - img "Pinned"
    - button "New ⌘N""
  `);

  await userEvent.click(page.elementLocator(row), { button: "right" });
  await userEvent.click(
    page.getByRole("menuitem", { name: "Unpin Tab Group" }),
  );
  await settled();
  await expect.element(pinnedHeading).not.toBeInTheDocument();
});

it("offers a project's group the project's pin in place of its own, from its menu and its row", async () => {
  await withProjects([{ id: "travel" }]);
  const trip = await newIn(TRAVEL);
  const rowOf = () =>
    page.elementLocator(
      document.querySelector(`[data-group-row="${trip}"]`) ?? document.body,
    );
  const menuItems = async () => {
    await userEvent.click(rowOf(), { button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: "Duplicate Tab Group" }))
      .toBeVisible();
    const names = [...document.querySelectorAll("[role=menuitem]")].map(
      (item) => item.textContent,
    );
    await userEvent.keyboard("{Escape}");
    return names.filter((name) => /pin/i.test(name ?? ""));
  };

  // In the pinned well: the project's unpin in the menu, and no pin on the
  // row, whose well's head has it.
  expect(await menuItems()).toEqual(["Unpin Project from Sidebar"]);
  await userEvent.hover(rowOf());
  expect(
    document.querySelector(
      `[data-group-row="${trip}"] [aria-label="Pin Tab Group"], [data-group-row="${trip}"] [aria-label="Pin Project to Sidebar"]`,
    ),
  ).toBeNull();

  await userEvent.click(rowOf(), { button: "right" });
  await userEvent.click(
    page.getByRole("menuitem", { name: "Unpin Project from Sidebar" }),
  );
  await settled();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([]);
  expect(rowsInUnpinned("travel")).toEqual([trip]);

  // In the dashed well: the project's pin, in the menu and on the row.
  expect(await menuItems()).toEqual(["Pin Project to Sidebar"]);
  await userEvent.hover(rowOf());
  await userEvent.click(
    page
      .elementLocator(
        document.querySelector(`[data-group-row="${trip}"]`) ?? document.body,
      )
      .getByRole("button", { name: "Pin Project to Sidebar" }),
  );
  await settled();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([{ id: "travel" }]);
  expect(rowsIn("travel")).toEqual([trip]);
  expect(projectOf(trip)).toBe("travel");

  // ⌘K offers the same for the group up.
  expect(up()).toBe(trip);
  getDefaultStore().set(commandMenuOpenAtom, true);
  await userEvent.fill(page.getByRole("combobox"), "pin");
  await expect
    .element(page.getByRole("option", { name: /Unpin Project from Sidebar/ }))
    .toBeVisible();
  expect(
    page.getByRole("option", { name: /Pin Tab Group/ }).elements(),
  ).toHaveLength(0);
  getDefaultStore().set(commandMenuOpenAtom, false);
  await settled();
});

it("files nothing for a group dropped onto a folded well, which takes it and stays folded", async () => {
  await withProjects([{ folded: true, id: "travel" }]);
  runWindowCommand("newChat");
  await settled();
  const loose = up();
  const words = "packing list";
  await userEvent.click(page.getByRole("textbox"));
  await userEvent.keyboard(words);
  await settled();

  const row = document.querySelector(`[data-group-row="${loose}"]`);
  if (!row) {
    throw new Error("the new group has no row");
  }
  await userEvent.dragAndDrop(page.elementLocator(row), travelHead());
  await settled();

  expect(projectOf(loose)).toBe("travel");
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { folded: true, id: "travel" },
  ]);
  expect(
    getDefaultStore()
      .get(draftsAtom)
      .find((draft) => draft.words === words)?.projectId,
  ).toBeUndefined();
});

it("keeps an unpinned well's groups together, dashed, at the top under New, until its last group closes", async () => {
  await withProjects([{ id: "travel" }]);
  const initial = looseRows();
  const first = await newIn(TRAVEL);
  const second = await newIn(TRAVEL);
  runWindowCommand("newChat");
  await settled();
  const loose = up();

  await unpinTravel();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([]);
  expect(getDefaultStore().get(unpinnedWellsAtom)).toEqual([{ id: "travel" }]);
  expect(document.querySelector("[data-well]")).toBeNull();
  expect(underNew()).toEqual(["travel", loose, ...initial]);
  expect(rowsInUnpinned("travel")).toEqual([second, first]);
  expect(projectOf(first)).toBe("travel");
  expect(
    document.querySelector(
      "[data-unpinned-well='travel'] rect[stroke-dasharray]",
    ),
  ).not.toBeNull();
  await expect
    .element(page.getByRole("button", { name: "Pin “Travel” to Sidebar" }))
    .toBeVisible();

  await userEvent.click(
    page.elementLocator(
      document.querySelector(`[data-group-row="${second}"]`) ?? document.body,
    ),
  );
  runWindowCommand("closeGroup");
  await settled();
  expect(rowsInUnpinned("travel")).toEqual([first]);
  await userEvent.click(
    page.elementLocator(
      document.querySelector(`[data-group-row="${first}"]`) ?? document.body,
    ),
  );
  runWindowCommand("closeGroup");
  await settled();
  expect(document.querySelector("[data-unpinned-well]")).toBeNull();
  expect(getDefaultStore().get(unpinnedWellsAtom)).toEqual([]);
  expect(underNew()).toEqual([loose, ...initial]);
});

it("pins an unpinned well again from its head, back among the wells", async () => {
  await withProjects([{ id: "garden" }, { id: "travel" }]);
  const trip = await newIn(TRAVEL);
  await unpinTravel();

  await userEvent.click(
    page.getByRole("button", { name: "Pin “Travel” to Sidebar" }),
  );
  await settled();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { id: "garden" },
    { id: "travel" },
  ]);
  expect(rowsIn("travel")).toEqual([trip]);
  expect(document.querySelector("[data-unpinned-well]")).toBeNull();
  expect(getDefaultStore().get(unpinnedWellsAtom)).toEqual([]);
});

it("titles a project's page in its own well New Tab, which the well already names", async () => {
  await withProjects([{ id: "travel" }]);
  const trip = await newIn(TRAVEL);

  expect(rowsIn("travel")).toEqual([trip]);
  expect(
    document.querySelector(`[data-group-row="${trip}"]`)?.textContent,
  ).toBe("New Tab");
});

it("puts a new group of an unpinned project in its well", async () => {
  await withProjects([{ id: "travel" }]);
  const trip = await newIn(TRAVEL);
  await unpinTravel();

  const made = await newIn(TRAVEL);
  expect(rowsInUnpinned("travel")).toEqual([made, trip]);
});

it("numbers an unpinned well's rows in its place under New, and folds it to one", async () => {
  await withProjects([{ id: "travel" }]);
  const initial = looseRows();
  const first = await newIn(TRAVEL);
  const second = await newIn(TRAVEL);
  runWindowCommand("newChat");
  await settled();
  const loose = up();
  await unpinTravel();
  expect(getDefaultStore().get(sidebarRowOrderAtom)).toEqual([
    second,
    first,
    loose,
    ...initial,
  ]);

  await userEvent.click(travelHead());
  await settled();
  expect(getDefaultStore().get(unpinnedWellsAtom)).toEqual([
    { folded: true, id: "travel" },
  ]);
  expect(rowsInUnpinned("travel")).toEqual([]);
  expect(getDefaultStore().get(sidebarRowOrderAtom)).toEqual([
    second,
    loose,
    ...initial,
  ]);
});

it("takes a well with no groups out of the sidebar when it is unpinned", async () => {
  await withProjects([{ id: "travel" }]);
  const initial = looseRows();

  await unpinTravel();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([]);
  expect(document.querySelector("[data-unpinned-well]")).toBeNull();
  expect(getDefaultStore().get(unpinnedWellsAtom)).toEqual([]);
  expect(looseRows()).toEqual(initial);
});

it("seeds a computer's wells on their first read from the projects whose chats moved last", async () => {
  await withProjects(null);
  const chat = (id: string, project: string, at: number): Chat => ({
    archived: false,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-12-02-${id}`),
    lastUserMessageAt: at,
    messageCount: 0,
    project,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title: id,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  });
  expect(getDefaultStore().get(projectWellsAtom)).toBeNull();

  sharedQueryClient.setQueryData(chatListOptions().queryKey, [
    chat("roses", "garden", 9),
    chat("lisbon", "travel", 5),
  ]);
  await settled();

  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { id: "garden" },
    { id: "travel" },
  ]);
  await expect
    .element(
      page
        .getByRole("navigation", { name: "Tab groups" })
        .getByRole("button", { exact: true, name: "Garden" }),
    )
    .toBeInTheDocument();
});

it("keeps the Projects page in one group of its own, the Projects row lit while it is up and closing back to the group before", async () => {
  await withProjects([{ id: "travel" }]);
  const row = page
    .getByRole("navigation", { name: "Tab groups" })
    .getByRole("button", { exact: true, name: "Projects" });
  const isLit = () => row.element().closest("[data-up]") !== null;
  const pagesAt = () =>
    getDefaultStore()
      .get(windowTabsAtom)
      .tabs.filter((tab) => tab.kind === "screen" && tab.href === "/projects");
  const before = up();

  await userEvent.click(row);
  await settled();
  const projects = up();
  expect(pagesAt().map((tab) => tab.group)).toEqual([projects]);
  expect(projects).not.toBe(before);
  expect(isLit()).toBe(true);
  // The row is the group's: it stands nowhere else in the list.
  expect(looseRows()).not.toContain(projects);

  // Closing its one tab goes back to the group it was opened from.
  runWindowCommand("closeTab");
  await settled();
  expect(up()).toBe(before);
  expect(isLit()).toBe(false);
  expect(pagesAt()).toEqual([]);

  // A new tab asked for in it opens a group of its own, and the row brings
  // back the one Projects group, which closes back to that group.
  await userEvent.click(row);
  await settled();
  const again = up();
  runWindowCommand("newTab");
  await settled();
  const fresh = up();
  expect(fresh).not.toBe(again);
  expect(pagesAt().map((tab) => tab.group)).toEqual([again]);
  await userEvent.click(row);
  await settled();
  expect(up()).toBe(again);
  expect(pagesAt()).toHaveLength(1);
  runWindowCommand("closeTab");
  await settled();
  expect(up()).toBe(fresh);
});

const pointer = (type: string, { x, y }: { x: number; y: number }) => {
  window.dispatchEvent(
    new PointerEvent(type, {
      buttons: type === "pointermove" ? 1 : 0,
      clientX: x,
      clientY: y,
      isPrimary: true,
    }),
  );
};

/**
 * Presses `from` 6px down from its top, lifts it, and lets it go at the
 * point `to` names once it is lifted (`whileHeld` reading the list as it
 * stands then), as a person's pointer would.
 */
async function carry(
  from: Element,
  to: () => { x: number; y: number },
  whileHeld?: () => void,
) {
  const box = from.getBoundingClientRect();
  const start = { x: box.left + 20, y: box.top + 6 };
  from.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      buttons: 1,
      clientX: start.x,
      clientY: start.y,
      isPrimary: true,
    }),
  );
  pointer("pointermove", { x: start.x, y: start.y + 20 });
  await settled();
  const point = to();
  pointer("pointermove", point);
  await settled();
  whileHeld?.();
  pointer("pointerup", point);
  await settled();
}

function itemOf(key: string): HTMLElement {
  const item = document.querySelector<HTMLElement>(
    `[data-group-list] [data-drop-item="${key}"]`,
  );
  if (!item) {
    throw new Error(`the list has no ${key}`);
  }
  return item;
}

it("unpins a well dragged by its head under New, its groups kept together where it is let go", async () => {
  await withProjects([{ id: "garden" }, { id: "travel" }]);
  const trip = await newIn(TRAVEL);
  runWindowCommand("newChat");
  await settled();
  const loose = up();

  await carry(travelHead().element(), () => {
    const list = itemOf(":new").closest("[data-group-list]");
    const bottom = list?.getBoundingClientRect().bottom ?? 0;
    return { x: 40, y: bottom - 2 };
  });

  expect(getDefaultStore().get(projectWellsAtom)).toEqual([{ id: "garden" }]);
  expect(getDefaultStore().get(unpinnedWellsAtom)).toEqual([{ id: "travel" }]);
  expect(underNew().at(0)).toBe(loose);
  expect(underNew().at(-1)).toBe("travel");
  expect(rowsInUnpinned("travel")).toEqual([trip]);
});

it("pins an unpinned well dragged by its head up among the wells, in front of the one it is let go on", async () => {
  await withProjects([{ id: "garden" }, { id: "travel" }]);
  const trip = await newIn(TRAVEL);
  await unpinTravel();

  await carry(travelHead().element(), () => {
    const { left, top } = itemOf("well:garden").getBoundingClientRect();
    return { x: left + 20, y: top + 6 };
  });

  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { id: "travel" },
    { id: "garden" },
  ]);
  expect(rowsIn("travel")).toEqual([trip]);
  expect(document.querySelector("[data-unpinned-well]")).toBeNull();
});

it("shows where a group held would be pinned only once it is held there, and pins one let go there", async () => {
  await withProjects([]);
  runWindowCommand("newChat");
  await settled();
  const loose = up();
  const row = document.querySelector(`[data-group-row="${loose}"]`);
  if (!row) {
    throw new Error("the new group has no row");
  }
  const pinPlace = () =>
    [...document.querySelectorAll("[data-drop-into]")].find(
      (each) => each.textContent === "Drop here to pin",
    );

  await carry(
    row,
    () => {
      // Picked up and held where it was: nothing has opened over the list.
      expect(pinPlace()).toBeUndefined();
      expect(document.querySelector('[data-drop-item=":pinned"]')).toBeNull();
      const { left, top } = itemOf(":divider").getBoundingClientRect();
      return { x: left + 40, y: top - 30 };
    },
    () => {
      expect(pinPlace()).not.toBeUndefined();
    },
  );

  expect(
    document.querySelector(
      `[data-drop-section="pinned"][data-drop-group="${loose}"]`,
    ),
  ).not.toBeNull();
  expect(itemOf(":pinned").textContent).toBe("Pinned");
  expect(pinPlace()).toBeUndefined();
});

/** Gives Travel two tab groups in another open window, and one in a window that is closed. */
async function openTravelElsewhere() {
  const store = getDefaultStore();
  const tabs = store.get(windowTabsAtom);
  const groups = ["ferry", "hotel", "closed"];
  store.set(seedWindowTabsAtom, {
    ...tabs,
    groups: {
      ...tabs.groups,
      ...Object.fromEntries(
        groups.map((group) => [group, { project: "travel" }]),
      ),
    },
    tabs: [
      ...tabs.tabs,
      ...groups.map((group) => ({
        group,
        href: "/apps",
        id: `tab_${group}`,
        kind: "screen" as const,
      })),
    ],
  });
  sharedQueryClient.setQueryData(
    rpcClient.window.live.tabGroupsElsewhere.experimental_liveKey(),
    [["ferry", "hotel"]],
  );
  await settled();
}

/** The number of Travel's tab groups in the other open window, on its head. */
function numberElsewhere() {
  return page
    .getByRole("button", {
      exact: true,
      name: "2 tab groups in another window",
    })
    .element();
}

it("counts a project's tab groups in the other open windows after its name, which is cut short before the number is", async () => {
  await withProjects([{ id: "travel" }]);
  const name = "Travel to the islands with everyone next summer";
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    { ...TRAVEL, name },
  ]);
  await openTravelElsewhere();

  const cut = page.getByText(name).element();
  const number = document.createRange();
  number.selectNodeContents(numberElsewhere());
  const plus = page.getByRole("button", { name: /^New chat in/ }).element();
  expect(cut.scrollWidth).toBeGreaterThan(cut.clientWidth);
  expect(number.toString()).toBe("2");
  expect(number.getBoundingClientRect().left).toBeGreaterThan(
    cut.getBoundingClientRect().right,
  );
  expect(number.getBoundingClientRect().right).toBeLessThanOrEqual(
    plus.getBoundingClientRect().left,
  );
});

it("lifts no well by a press on its number of tab groups in other windows", async () => {
  await withProjects([{ id: "travel" }]);
  await openTravelElsewhere();

  await carry(
    numberElsewhere(),
    () => ({ x: 40, y: 300 }),
    () => {
      expect(document.querySelector("[data-held-well]")).toBeNull();
    },
  );
});

it("moves a group into another well the sidebar shows, and out of its well, from its menu", async () => {
  await withProjects([{ id: "garden" }, { id: "travel" }]);
  const trip = await newIn(TRAVEL);
  const openMenu = async () => {
    await userEvent.click(
      page.elementLocator(
        document.querySelector(`[data-group-row="${trip}"]`) ?? document.body,
      ),
      { button: "right" },
    );
  };

  await openMenu();
  await userEvent.click(
    page.getByRole("menuitem", { name: "Move to Project" }),
  );
  // Every well shown but the group's own.
  const offered = page.getByRole("menu").last().getByRole("menuitem");
  await expect.element(offered).toMatchTextContent(/Garden$/);
  await userEvent.click(offered);
  await settled();
  expect(rowsIn("garden")).toEqual([trip]);
  expect(rowsIn("travel")).toEqual([]);

  await openMenu();
  await userEvent.click(
    page.getByRole("menuitem", { name: "Remove from Project" }),
  );
  await settled();
  expect(projectOf(trip)).toBeUndefined();
  expect(looseRows()[0]).toBe(trip);

  await openMenu();
  await expect
    .element(page.getByRole("menuitem", { name: "Duplicate Tab Group" }))
    .toBeVisible();
  expect(
    page.getByRole("menuitem", { name: "Remove from Project" }).query(),
  ).toBeNull();
});

it("offers a row the wells as they are now, one pinned or renamed while the row stood still included", async () => {
  await withProjects([{ id: "garden" }]);
  const [loose] = looseRows();
  const offered = async () => {
    await userEvent.click(
      page.elementLocator(
        document.querySelector(`[data-group-row="${loose}"]`) ?? document.body,
      ),
      { button: "right" },
    );
    await userEvent.click(
      page.getByRole("menuitem", { name: "Move to Project" }),
    );
    const names = page
      .getByRole("menu")
      .last()
      .getByRole("menuitem")
      .elements()
      .map((item) => item.querySelector(".truncate")?.textContent);
    await userEvent.keyboard("{Escape}{Escape}");
    await settled();
    return names;
  };
  expect(await offered()).toEqual(["Garden"]);

  seedWells([{ id: "garden" }, { id: "travel" }]);
  await settled();
  expect(await offered()).toEqual(["Garden", "Travel"]);

  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    { ...TRAVEL, name: "Lisbon" },
    GARDEN,
  ]);
  await settled();
  expect(await offered()).toEqual(["Garden", "Lisbon"]);
});
