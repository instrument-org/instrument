// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { draftsAtom } from "@/client/drafts/store";
import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import {
  ChatIdSchema,
  type ComputerListing,
  StoreId,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { chatListOptions } from "./chat-list-query";
import { type Chat, type Project } from "./chats";
import { projectWellsAtom, seedProjectWellsAtom } from "./project-wells";
import { selectedTabIn } from "./tab-model";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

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
  missing: false,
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
  wells = [{ id: "travel" }],
}: {
  garden?: Partial<ProjectDetails>;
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
    TRAVEL_DETAILS,
  );
  const gardenDetails: ProjectDetails = {
    ...GARDEN,
    folder: "/Users/sam/Garden",
    missing: false,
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

function sidePanel() {
  return page.getByRole("complementary", { name: "Side Panel" });
}

/** The tab up, in the group up. */
function tabUp() {
  const store = getDefaultStore();
  return selectedTabIn(store.get(windowTabsAtom), store.get(groupOnScreenAtom));
}

/** The project the new chat of the tab up is filed under. */
function pageProject() {
  const tab = tabUp();
  return tab === undefined
    ? undefined
    : getDefaultStore().get(newChatBoxesAtom)[tab.id]?.projectId;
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
  // A page of a pinned project offers no pin.
  await expect
    .element(page.getByRole("button", { name: "Pin to Sidebar" }))
    .not.toBeInTheDocument();
});

it("files the chat sent from the page under the project", async () => {
  await withProjects();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  await userEvent.keyboard("hotels near the river{Enter}");
  await expect
    .poll(
      () =>
        getDefaultStore()
          .get(draftsAtom)
          .find((draft) => draft.words === "hotels near the river")?.projectId,
    )
    .toBe("travel");
});

it("opens every project in the side panel from the Projects heading", async () => {
  await withProjects();
  await userEvent.click(projectsHeading());
  await settled();

  const panel = sidePanel();
  await expect
    .element(panel.getByRole("heading", { name: "Projects" }))
    .toBeVisible();
  await expect.element(panel.getByPlaceholder("Search projects")).toBeVisible();
  await expect
    .element(panel.getByRole("button", { name: /^Travel/ }))
    .toBeVisible();
  await expect
    .element(panel.getByRole("button", { name: /^Garden/ }))
    .toBeVisible();
  await expect
    .element(panel.getByRole("button", { name: "New Project" }))
    .toBeVisible();

  await userEvent.fill(panel.getByPlaceholder("Search projects"), "gar");
  await expect
    .element(panel.getByRole("button", { name: /^Travel/ }))
    .not.toBeInTheDocument();
});

it("opens a project's page from its row in the side panel, and its page once only", async () => {
  await withProjects();
  await userEvent.click(projectsHeading());
  await settled();
  const row = () => sidePanel().getByRole("button", { name: /^Garden/ });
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

it("pins a project from its menu in the side panel, which adds its well", async () => {
  await withProjects();
  await userEvent.click(projectsHeading());
  await settled();
  const panel = sidePanel();
  await userEvent.click(panel.getByRole("button", { name: /^Garden/ }), {
    button: "right",
  });
  await userEvent.click(page.getByRole("menuitem", { name: "Pin to Sidebar" }));
  await settled();

  expect(getDefaultStore().get(projectWellsAtom)).toEqual([
    { id: "travel" },
    { id: "garden" },
  ]);
  expect(document.querySelector('[data-well="garden"]')).not.toBeNull();
});

it("opens the project's page from Command K", async () => {
  await withProjects();
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project");
  await expect
    .element(page.getByRole("option", { name: /Garden/ }).first())
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(pageProject()).toBe("garden");
  await expect.element(pageHeading("Garden")).toBeVisible();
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

it("offers Pin to Sidebar on the page of a project not pinned, which pins it", async () => {
  await withProjects({ wells: [] });
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project{Enter}");
  await settled();
  await expect.element(pageHeading("Garden")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Pin to Sidebar" }));
  await settled();
  expect(getDefaultStore().get(projectWellsAtom)).toEqual([{ id: "garden" }]);
  await expect
    .element(page.getByRole("button", { name: "Pin to Sidebar" }))
    .not.toBeInTheDocument();
});

it("says where a missing folder was, with Edit Project…, in place of the instructions and files", async () => {
  await withProjects({
    garden: {
      folder: undefined,
      hints: { folderName: "Garden", shownPath: "Dropbox/Garden" },
      missing: true,
    },
  });
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("garden project{Enter}");
  await settled();

  const folder = page.getByRole("region", { name: "Folder" });
  await expect
    .element(folder)
    .toMatchTextContent("Folder not on this computer");
  await expect.element(folder).toMatchTextContent("It was at ~/Dropbox/Garden");
  await expect
    .element(folder.getByRole("button", { name: "Edit Project…" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("region", { name: "Files" }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: /Instructions/ }))
    .not.toBeInTheDocument();
  await expect
    .element(
      page.getByRole("region", { name: "Chats" }).getByText("Roses for shade"),
    )
    .toBeVisible();
});
