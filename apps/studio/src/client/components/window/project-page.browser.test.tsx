// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { draftsAtom } from "@/client/drafts/store";
import {
  draftInNewChatBox,
  newChatBoxesAtom,
  pickedNewChatProject,
} from "@/client/drafts/new-chat-box";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import {
  ChatIdSchema,
  type ComputerListing,
  StoreId,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { chatListOptions } from "./chat-list-query";
import { type Chat, type Project } from "./chats";
import { projectWellsAtom, seedProjectWellsAtom } from "./project-wells";
import {
  chatOfTab,
  projectPageOf,
  selectedTabIn,
} from "@/shared/window/tab-model";
import { runWindowCommand } from "./use-window-commands";
import { appTabsAtom } from "./app-tabs";
import { closedGroupTabOf } from "@/shared/window/closed-entry";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

// Deleting a project and its Undo answer at once, as main would, the list
// read again with the project retired or back; every other request stays
// unanswered (`renderAppWindow`).
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/client/rpc/client")>();
  const retiring = (retired: boolean) => {
    const call = async ({ projectId }: { projectId: string }) => {
      const { sharedQueryClient: client } =
        await import("@/client/lib/tab-router");
      client.setQueryData(
        actual.rpcClient.workspace.projects.list.queryKey(),
        (list: Project[] | undefined) =>
          list?.map(({ retired: _was, ...project }) =>
            project.id !== projectId
              ? { ...project, ...(_was ? { retired: _was } : {}) }
              : retired
                ? { ...project, retired: true as const }
                : project,
          ),
      );
    };
    return {
      call,
      mutationOptions: (options: object): object => ({
        ...options,
        mutationFn: call,
      }),
    };
  };
  const over = <T extends object>(target: T, key: string, value: unknown) =>
    new Proxy(target, {
      get: (from, name) =>
        name === key ? value : (Reflect.get(from, name) as unknown),
    });
  const projects = over(
    over(actual.rpcClient.workspace.projects, "retire", retiring(true)),
    "restore",
    retiring(false),
  );
  return {
    ...actual,
    rpcClient: over(
      actual.rpcClient,
      "workspace",
      over(actual.rpcClient.workspace, "projects", projects),
    ),
  };
});

const TRAVEL: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  id: "travel",
  name: "Travel",
};
const GARDEN: Project = { created: new Date(2), id: "garden", name: "Garden" };

const TRAVEL_FOLDER = "/Users/sam/Travel";

type ProjectDetails = NonNullable<RPCOutput["workspace"]["projects"]["get"]>;

const TRAVEL_DETAILS: ProjectDetails = {
  ...TRAVEL,
  folder: TRAVEL_FOLDER,
  instructions: "Book refundable fares only.",
};

const TRAVEL_LISTING: ComputerListing = {
  display: "~/Travel",
  entries: [
    { kind: "file", name: ".DS_Store", path: `${TRAVEL_FOLDER}/.DS_Store` },
    {
      kind: "file",
      modifiedAt: 5,
      name: "itinerary.md",
      path: `${TRAVEL_FOLDER}/itinerary.md`,
    },
  ],
  kind: "listing",
  path: TRAVEL_FOLDER,
  total: 2,
  truncated: false,
};

const LISBON = chat("lisbon", "Flights to Lisbon", "travel", 9);

function chat(id: string, title: string, project: string, at: number): Chat {
  return {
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
    title,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  };
}

/**
 * The window with Travel and Garden, Travel pinned as a well, its folder
 * here with instructions and a file in it, and a chat filed under it.
 */
async function withProjects({
  garden = {},
  travel = {},
  wells = [{ id: "travel" }],
}: {
  garden?: Partial<ProjectDetails>;
  travel?: Partial<ProjectDetails>;
  wells?: { id: string }[];
} = {}) {
  await renderAppWindow();
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    TRAVEL,
    GARDEN,
  ]);
  sharedQueryClient.setQueryData(
    rpcClient.workspace.projects.get.queryKey({
      input: { projectId: "travel" },
    }),
    { ...TRAVEL_DETAILS, ...travel },
  );
  const gardenDetails: ProjectDetails = {
    ...GARDEN,
    folder: "/Users/sam/Garden",
    ...garden,
  };
  sharedQueryClient.setQueryData(
    rpcClient.workspace.projects.get.queryKey({
      input: { projectId: "garden" },
    }),
    gardenDetails,
  );
  sharedQueryClient.setQueryData(
    computerFolderOptions({ id: WINDOW_ID, path: TRAVEL_FOLDER }).queryKey,
    TRAVEL_LISTING,
  );
  sharedQueryClient.setQueryData(chatListOptions().queryKey, [
    LISBON,
    chat("roses", "Roses for shade", "garden", 4),
  ]);
  getDefaultStore().set(seedProjectWellsAtom, wells);
  await settled();
}

/** The Projects heading over the sidebar's wells. */
function projectsHeading() {
  return page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { exact: true, name: "Projects" });
}

/** The rows of the Projects page. */
function projectRows() {
  return page.getByRole("list", { name: "Projects" });
}

/** The tab up, in the group up. */
function tabUp() {
  const store = getDefaultStore();
  return selectedTabIn(store.get(windowTabsAtom), store.get(groupOnScreenAtom));
}

/** The project whose page the tab up is, by its address. */
function pageProject() {
  const tab = tabUp();
  return tab === undefined ? undefined : projectPageOf(tab);
}

/** The project the new chat of the tab up is filed under, as its box or its draft has it. */
function filedProject() {
  const tab = tabUp();
  if (tab === undefined) {
    return undefined;
  }
  const store = getDefaultStore();
  const boxes = store.get(newChatBoxesAtom);
  return pickedNewChatProject(
    draftInNewChatBox(store.get(draftsAtom), boxes, tab.id),
    boxes[tab.id],
  );
}

/** The rows of the @ menu up in the box, as their text. */
function mentionRows() {
  return [
    ...document.querySelectorAll(
      '[data-slot="popover-content"] button, [data-slot="popover-content"] > div',
    ),
  ].map((row) => row.textContent);
}

/** A project named with @ in the box up, its menu's first match taken. */
async function mention(find: string, name: string) {
  await userEvent.keyboard(`@${find}`);
  await vi.waitFor(() => {
    expect(mentionRows().some((row) => row?.endsWith(name))).toBe(true);
  });
  await userEvent.keyboard("{Enter}");
  await settled();
}

/** The project's page in the tab up: its name as the page's heading. */
function pageHeading(name: string) {
  return page
    .elementLocator(document.body)
    .getByRole("heading", { level: 1, name });
}

it("opens a well's + as the project's page, its box focused, with its instructions, chats and files", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();

  expect(pageProject()).toBe("travel");
  await expect.element(pageHeading("Travel")).toBeVisible();
  await expect
    .element(page.getByText("Book refundable fares only."))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Edit Instructions" }))
    .toBeVisible();
  await expect
    .element(
      page
        .getByRole("region", { name: "Chats" })
        .getByText("Flights to Lisbon"),
    )
    .toBeVisible();
  await expect
    .element(
      page.getByRole("region", { name: "Chats" }).getByText("Roses for shade"),
    )
    .not.toBeInTheDocument();
  await expect
    .element(
      page.getByRole("region", { name: "Files" }).getByText("itinerary.md"),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("region", { name: "Files" }).getByText(".DS_Store"))
    .not.toBeInTheDocument();
  expect(
    document.activeElement?.closest("[contenteditable=true]"),
  ).not.toBeNull();
  // Its head, then its instructions, then its box, then its chats.
  const heading = document.querySelector("h1");
  const instructions = document.querySelector("[aria-label=Instructions]");
  const box = document.activeElement;
  const chats = document.querySelector("[aria-label=Chats]");
  const follows = (a: Element | null | undefined, b: Element | null) =>
    a && b
      ? Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      : false;
  expect(follows(heading, instructions)).toBe(true);
  expect(follows(instructions, box ?? null)).toBe(true);
  expect(follows(box, chats)).toBe(true);
  // A page of a pinned project offers to unpin it from its ⋯ menu.
  await userEvent.click(page.getByRole("button", { name: "More" }));
  await expect
    .element(page.getByRole("menuitem", { name: "Unpin from Sidebar" }))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("keeps a project's page on its project: no Project button, and Backspace or an @-mention leaves it", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  await expect.element(pageHeading("Travel")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /^Project(:.*)?$/ }))
    .not.toBeInTheDocument();

  await userEvent.keyboard("{Backspace}");
  await settled();
  expect(pageProject()).toBe("travel");
  await expect.element(pageHeading("Travel")).toBeVisible();

  await userEvent.keyboard("ask ");
  await mention("gar", "Garden");
  expect(pageProject()).toBe("travel");
  // Filed as its words settle into a draft.
  await expect.poll(filedProject).toBe("travel");
  await expect.element(pageHeading("Travel")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /^Project(:.*)?$/ }))
    .not.toBeInTheDocument();
  // A draft is saved for "ask " alone when typing pauses there, and again
  // with the mention.
  const draft = () =>
    getDefaultStore()
      .get(draftsAtom)
      .find((each) => each.words.startsWith("ask "));
  await expect
    .poll(() => draft()?.words)
    .toContain("instrument://project/garden");
  expect(draft()?.projectId).toBe("travel");
});

it("shows a project picked on a new tab as the pill beside +, the tab staying a new tab", async () => {
  await withProjects();
  runWindowCommand("newChat");
  await settled();
  await userEvent.click(
    page.getByRole("button", { exact: true, name: "Project" }),
  );
  await userEvent.click(page.getByRole("option", { name: "Garden" }));
  await settled();

  await expect
    .element(page.getByRole("button", { name: "Project: Garden" }))
    .toBeVisible();
  expect(pageProject()).toBeUndefined();
  expect(filedProject()).toBe("garden");
  await expect.element(pageHeading("Garden")).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("region", { name: "Chats" }))
    .not.toBeInTheDocument();

  // Backspace in the empty box takes it off.
  await userEvent.keyboard("{Backspace}");
  await settled();
  expect(filedProject()).toBeUndefined();
  await expect
    .element(page.getByRole("button", { exact: true, name: "Project" }))
    .toBeVisible();

  // The first project named picks it; one named after that stays a mention.
  await mention("gar", "Garden");
  await expect
    .element(page.getByRole("button", { name: "Project: Garden" }))
    .toBeVisible();
  await mention("tra", "Travel");
  expect(filedProject()).toBe("garden");
  expect(pageProject()).toBeUndefined();
  await expect.element(pageHeading("Travel")).not.toBeInTheDocument();

  // Its × takes it off.
  await userEvent.click(
    page.getByRole("button", { name: "Take out of Garden" }),
  );
  await settled();
  expect(filedProject()).toBeUndefined();
});

it("opens a project's page rather than bringing up a new tab with that project picked", async () => {
  await withProjects();
  runWindowCommand("newChat");
  await settled();
  await userEvent.click(
    page.getByRole("button", { exact: true, name: "Project" }),
  );
  await userEvent.click(page.getByRole("option", { name: "Garden" }));
  await settled();
  const plain = tabUp()?.id;

  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project");
  await expect
    .element(page.getByRole("option", { name: /Garden/ }).first())
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(tabUp()?.id).not.toBe(plain);
  expect(pageProject()).toBe("garden");
});

it("titles a project's page by the project, with its mark, in the sidebar row, the strip and the window", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  expect(
    document.querySelector('[aria-label="Travel tab group"]'),
  ).not.toBeNull();
  expect(document.title).toBe("Travel");

  // A second tab in the group puts up its strip; a new tab there is the
  // project's page too, so both are named for the project and wear its mark.
  const pageTab = tabUp()?.id ?? "";
  runWindowCommand("newTab");
  await settled();
  const strip = (id: string) =>
    document.querySelector(`[data-tab-key="${id}"]`);
  await expect.poll(() => strip(pageTab)?.textContent).toContain("Travel");
  expect(strip(pageTab)?.querySelector(".project-tint")).not.toBeNull();
  const second = tabUp()?.id ?? "";
  expect(second).not.toBe(pageTab);
  expect(strip(second)?.textContent).toContain("Travel");
  expect(strip(second)?.querySelector(".project-tint")).not.toBeNull();
});

/** The projects list as main sends it again, as after a change in another window. */
async function projectsListed(projects: Project[]) {
  sharedQueryClient.setQueryData(
    rpcClient.workspace.projects.list.queryKey(),
    projects,
  );
  await settled();
}

/** Words typed into the box up, once they settle into a draft. */
async function typed(words: string) {
  await userEvent.keyboard(words);
  await expect
    .poll(() =>
      getDefaultStore()
        .get(draftsAtom)
        .some((draft) => draft.words === words),
    )
    .toBe(true);
}

/** The words in the box up. */
function boxWords() {
  return page.getByRole("textbox").element().textContent;
}

it("turns a project's page into a new tab as its own Delete deletes the project, its words kept, and Undo leaves it a new tab with the project picked", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  await typed("Hotels in Lisbon");
  expect(filedProject()).toBe("travel");

  await userEvent.click(page.getByRole("button", { name: "More" }));
  await userEvent.click(
    page.getByRole("menuitem", { name: "Delete Project…" }),
  );
  await userEvent.click(
    page
      .getByRole("alertdialog")
      .getByRole("button", { exact: true, name: "Delete Project" }),
  );
  await settled();
  await expect.poll(pageProject).toBeUndefined();
  await expect.element(pageHeading("Travel")).not.toBeInTheDocument();
  expect(filedProject()).toBeUndefined();
  expect(boxWords()).toBe("Hotels in Lisbon");
  const tab = tabUp();
  expect(tab?.kind === "screen" ? tab.href : undefined).toMatch(
    /^\/chats\?draft=/,
  );
  await expect
    .element(page.getByRole("button", { exact: true, name: "Project" }))
    .toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await settled();
  await expect
    .poll(
      () =>
        sharedQueryClient
          .getQueryData<Project[]>(rpcClient.workspace.projects.list.queryKey())
          ?.find((project) => project.id === "travel")?.retired,
    )
    .toBeUndefined();
  expect(pageProject()).toBeUndefined();
  await expect.poll(filedProject).toBe("travel");
  expect(boxWords()).toBe("Hotels in Lisbon");
});

it("turns a project's page into a new tab as another window deletes the project, says so with Undo, and Undo leaves it one with the project picked", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  await typed("Trains to Porto");

  await projectsListed([{ ...TRAVEL, retired: true }, GARDEN]);
  await expect.poll(pageProject).toBeUndefined();
  expect(filedProject()).toBeUndefined();
  expect(boxWords()).toBe("Trains to Porto");
  expect(document.title).toBe("New Tab");
  await expect.element(page.getByText("“Travel” was deleted")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect
    .poll(
      () =>
        sharedQueryClient
          .getQueryData<Project[]>(rpcClient.workspace.projects.list.queryKey())
          ?.find((project) => project.id === "travel")?.retired,
    )
    .toBeUndefined();
  expect(pageProject()).toBeUndefined();

  await projectsListed([TRAVEL, GARDEN]);
  expect(pageProject()).toBeUndefined();
  await expect.element(pageHeading("Travel")).not.toBeInTheDocument();
  await expect.poll(filedProject).toBe("travel");
  expect(boxWords()).toBe("Trains to Porto");
});

it("takes a deleted project off a new tab's pill until it is back, and reads a folded-in one as the project it went into", async () => {
  await withProjects();
  runWindowCommand("newChat");
  await settled();
  await userEvent.click(
    page.getByRole("button", { exact: true, name: "Project" }),
  );
  await userEvent.click(page.getByRole("option", { name: "Garden" }));
  await settled();
  await typed("Roses");

  await projectsListed([TRAVEL, { ...GARDEN, retired: true }]);
  await expect
    .element(page.getByRole("button", { exact: true, name: "Project" }))
    .toBeVisible();
  await expect.poll(filedProject).toBeUndefined();
  expect(boxWords()).toBe("Roses");

  // Its delete undone in another window.
  await projectsListed([TRAVEL, GARDEN]);
  await expect.poll(filedProject).toBe("garden");
});

it("turns the page of a project folded into another into that project's page", async () => {
  await withProjects({ wells: [{ id: "travel" }, { id: "garden" }] });
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Garden”" }),
  );
  await settled();
  await typed("Roses");
  expect(pageProject()).toBe("garden");

  await projectsListed([
    TRAVEL,
    { ...GARDEN, aliasOf: "travel", name: "Travel", retired: true },
  ]);
  await expect.poll(pageProject).toBe("travel");
  await expect.poll(filedProject).toBe("travel");
  await expect.element(pageHeading("Travel")).toBeVisible();
  expect(boxWords()).toBe("Roses");
});

it("keeps a closed project's page on the closed list as its page, for Shift+Command+T", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  runWindowCommand("newTab");
  await settled();
  runWindowCommand("previousTab");
  await settled();
  expect(pageProject()).toBe("travel");
  runWindowCommand("closeTab");
  await settled();

  const [closed] = getDefaultStore().get(appTabsAtom).recentlyClosed;
  const tab = closed && closedGroupTabOf(closed);
  expect(tab?.kind === "screen" ? tab.href : undefined).toBe(
    "/chats?project=travel",
  );
});

it("shows the start of the instructions formatted, fading where they go on", async () => {
  await withProjects({
    travel: {
      instructions: `## Booking\n\n- **Always** refundable\n${"- Ask first\n".repeat(30)}`,
    },
  });
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  const long = page
    .getByRole("region", { name: "Instructions" })
    .getByRole("img")
    .element() as HTMLElement;
  expect(long.querySelector("h2")?.textContent).toBe("Booking");
  expect(long.querySelector("strong")?.textContent).toBe("Always");
  expect(long.offsetHeight).toBe(160);
  await vi.waitFor(() => {
    expect(getComputedStyle(long).maskImage).not.toBe("none");
  });
});

it("opens Edit Instructions beside the page, keeping the page in its tab", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  const pageTab = tabUp()?.id;

  await userEvent.click(
    page.getByRole("button", { name: "Edit Instructions" }),
  );
  await settled();

  const store = getDefaultStore();
  const group = store.get(groupOnScreenAtom) ?? "";
  const tabs = store.get(windowTabsAtom);
  const beside = [tabs.activeByGroup[group], tabs.besideByGroup?.[group]];
  // The page and the file, on the group's two sides.
  expect(beside).toContain(pageTab);
  const file = tabs.tabs.find(
    (tab) => beside.includes(tab.id) && tab.id !== pageTab,
  );
  expect(file?.kind === "screen" ? file.href : undefined).toContain(
    "AGENTS.md",
  );
});

it.each([
  {
    opens: "the project's folder from its path",
    path: TRAVEL_FOLDER,
    press: () =>
      page
        .getByLabelText(/Travel$/)
        .getByRole("button", { exact: true, name: "Travel" }),
  },
  {
    opens: "the project's folder from the Files heading",
    path: TRAVEL_FOLDER,
    press: () =>
      page
        .getByRole("region", { name: "Files" })
        .getByRole("button", { exact: true, name: "Files" }),
  },
  {
    opens: "a file",
    path: `${TRAVEL_FOLDER}/itinerary.md`,
    press: () => page.getByRole("button", { name: "itinerary.md" }),
  },
  {
    opens: "another of the project's folders",
    path: "/Users/sam/Receipts",
    press: () =>
      page
        .getByRole("region", { name: "Other folders" })
        .getByRole("button", { name: "Receipts" }),
  },
])("opens $opens beside the page", async ({ path, press }) => {
  await withProjects({
    travel: { folders: [{ path: "/Users/sam/Receipts" }] },
  });
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  const pageTab = tabUp()?.id;

  await userEvent.click(press());
  await settled();

  const store = getDefaultStore();
  const group = store.get(groupOnScreenAtom) ?? "";
  const tabs = store.get(windowTabsAtom);
  const beside = [tabs.activeByGroup[group], tabs.besideByGroup?.[group]];
  expect(beside).toContain(pageTab);
  const opened = tabs.tabs.find(
    (tab) => beside.includes(tab.id) && tab.id !== pageTab,
  );
  expect(opened?.kind === "screen" ? opened.href : undefined).toMatch(
    new RegExp(`${encodeURIComponent(path)}(&|$)`),
  );
});

it("opens the Projects page from the Projects heading, every project on it", async () => {
  await withProjects();
  await userEvent.click(projectsHeading());
  await settled();

  await expect.element(pageHeading("Projects")).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search projects" });
  await expect.element(search).toBeVisible();
  await expect
    .element(projectRows().getByRole("button", { name: /^Travel/ }))
    .toBeVisible();
  await expect
    .element(projectRows().getByRole("button", { name: /^Garden/ }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "New Project" }))
    .toBeVisible();

  await userEvent.fill(search, "gar");
  await expect
    .element(projectRows().getByRole("button", { name: /^Travel/ }))
    .not.toBeInTheDocument();
});

it("opens a project's page from its row on the Projects page, and its page once only", async () => {
  await withProjects();
  await userEvent.click(projectsHeading());
  await settled();
  const row = () => projectRows().getByRole("button", { name: /^Garden/ });
  await userEvent.click(row());
  await settled();
  expect(pageProject()).toBe("garden");
  await expect.element(pageHeading("Garden")).toBeVisible();
  const opened = tabUp()?.id;

  // Asked for again, the page already open comes up.
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project");
  await expect
    .element(page.getByRole("option", { name: /Garden/ }).first())
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(tabUp()?.id).toBe(opened);
});

it("pins a project from its menu on the Projects page, which adds its well", async () => {
  await withProjects();
  await userEvent.click(projectsHeading());
  await settled();
  await userEvent.click(
    projectRows().getByRole("button", { name: /^Garden/ }),
    {
      button: "right",
    },
  );
  await userEvent.click(page.getByRole("menuitem", { name: "Pin to Sidebar" }));
  await settled();

  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { id: "travel" },
    { id: "garden" },
  ]);
  expect(document.querySelector('[data-well="garden"]')).not.toBeNull();
});

/** Travel picked from Command K. */
async function travelFromCommandK() {
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("travel project");
  await expect
    .element(page.getByRole("option", { name: /Travel/ }).first())
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await settled();
}

it("opens a project from Command K in a group of its own, coming back only to one that is its page alone and untouched", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  const working = getDefaultStore().get(groupOnScreenAtom);
  const first = tabUp()?.id ?? "";
  // A new tab in a group in the well is the project's page, and the first
  // page has gone on to a chat, so the group is a chat with a page beside it.
  runWindowCommand("newTab");
  await settled();
  getGroupTabRouter(first)?.history.push(`/chats/${LISBON.id}`);
  await settled();
  expect(
    getDefaultStore()
      .get(windowTabsAtom)
      .tabs.filter((tab) => tab.group === working)
      .map(chatOfTab),
  ).toEqual([LISBON.id, undefined]);
  expect(pageProject()).toBe("travel");
  const besideChat = tabUp()?.id;

  await travelFromCommandK();
  const opened = getDefaultStore().get(groupOnScreenAtom);
  expect(opened).not.toBe(working);
  expect(tabUp()?.id).not.toBe(besideChat);
  expect(pageProject()).toBe("travel");
  const lone = tabUp()?.id;

  // A group that is only the page, untouched, comes back.
  runWindowCommand("newChat");
  await settled();
  await travelFromCommandK();
  expect(getDefaultStore().get(groupOnScreenAtom)).toBe(opened);
  expect(tabUp()?.id).toBe(lone);

  // Written in, it is the person's work, and the project opens anew.
  await typed("Window seats");
  await travelFromCommandK();
  expect(getDefaultStore().get(groupOnScreenAtom)).not.toBe(opened);
  expect(tabUp()?.id).not.toBe(lone);
  expect(pageProject()).toBe("travel");
});

it("opens the project's page from the crumb over a chat filed under it", async () => {
  await withProjects();
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.info.experimental_liveOptions({
      input: { id: LISBON.id },
    }).queryKey,
    {
      createdAt: new Date(),
      id: LISBON.id,
      title: LISBON.title,
      updatedAt: new Date(),
    },
  );
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.folders.experimental_liveOptions({
      input: { id: LISBON.id },
    }).queryKey,
    {},
  );
  window.__studioDrive?.goto(`/chats/${LISBON.id}`);
  await settled();
  const chatTab = tabUp()?.id;

  await userEvent.click(page.getByRole("button", { name: "Open “Travel”" }));
  await settled();
  expect(pageProject()).toBe("travel");
  expect(tabUp()?.id).not.toBe(chatTab);
  await expect.element(pageHeading("Travel")).toBeVisible();
});

it("offers Pin to Sidebar in the ⋯ menu of a project not pinned", async () => {
  await withProjects({ wells: [] });
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project{Enter}");
  await settled();
  await expect.element(pageHeading("Garden")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "More" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Pin to Sidebar" }));
  await settled();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([{ id: "garden" }]);
});

it("says a project has no chats yet, keeping its files in their column", async () => {
  await withProjects();
  sharedQueryClient.setQueryData(chatListOptions().queryKey, []);
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();

  const chats = page.getByRole("region", { name: "Chats" });
  await expect.element(chats).toMatchTextContent("ChatsNo chats yet");
  const files = page.getByRole("region", { name: "Files" });
  await expect.element(files.getByText("itinerary.md")).toBeVisible();
  // Two columns side by side: Files to the right of Chats, on its line.
  const chatsBox = chats.element().getBoundingClientRect();
  const filesBox = files.element().getBoundingClientRect();
  expect(filesBox.left).toBeGreaterThan(chatsBox.right);
  expect(filesBox.top).toBe(chatsBox.top);
});

it("says a project's folder has no files yet, hidden ones aside", async () => {
  await withProjects();
  sharedQueryClient.setQueryData(
    computerFolderOptions({ id: WINDOW_ID, path: TRAVEL_FOLDER }).queryKey,
    { ...TRAVEL_LISTING, entries: TRAVEL_LISTING.entries.slice(0, 1) },
  );
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  await expect
    .element(page.getByRole("region", { name: "Files" }))
    .toMatchTextContent("FilesNo files yet");
});

it("says where a missing folder was, with Locate…, in place of its files, its other folders still listed", async () => {
  await withProjects({
    garden: {
      folder: undefined,
      folders: [{ path: "/Users/sam/Receipts" }],
      hints: { folderName: "Garden", shownPath: "Dropbox/Garden" },
      missing: true,
    },
  });
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project{Enter}");
  await settled();

  const folder = page
    .getByRole("region", { name: "Files" })
    .getByRole("region", { name: "Folder" });
  await expect
    .element(folder)
    .toMatchTextContent("Folder not on this computer");
  await expect.element(folder).toMatchTextContent("It was at ~/Dropbox/Garden");
  await expect
    .element(folder.getByRole("button", { name: "Locate…" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Receipts" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Instructions/ }))
    .not.toBeInTheDocument();
  await expect
    .element(
      page.getByRole("region", { name: "Chats" }).getByText("Roses for shade"),
    )
    .toBeVisible();
});
