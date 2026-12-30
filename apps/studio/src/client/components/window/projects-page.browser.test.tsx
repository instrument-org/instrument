import { ariaSnapshot } from "@/tests/aria-snapshot";
import { renderInBrowser } from "@/tests/render-browser";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { type Chat, type Project } from "./chats";
import { projectWellsAtom, seedProjectWellsAtom } from "./project-wells";
import { ProjectsPage } from "./projects-page";
import { ShellContext, type WindowShell } from "./shell-context";

const listed = vi.hoisted(() => ({ chats: [] as unknown[] }));
vi.mock("./chat-list-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-list-query")>()),
  chatListOptions: () => ({
    queryFn: () => listed.chats,
    queryKey: ["chat-list"],
  }),
}));

// The cloud service the page's projects may still arrive from, or none.
const cloudWait = vi.hoisted(() => ({ service: null as null | string }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspaces.live.cloudWait" ? cloudWait.service : undefined,
    },
  ),
}));

const TRAVEL: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  emoji: "✈️",
  id: "travel",
  name: "Travel",
};
const GARDEN: Project = { created: new Date(2), id: "garden", name: "Garden" };
const TAXES: Project = { created: new Date(3), id: "taxes", name: "Taxes" };
const OLD: Project = {
  created: new Date(4),
  id: "old",
  name: "Old",
  retired: true,
};

function chat(id: string, project: string, at: Date, archived = false): Chat {
  return {
    archived,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-12-02-${id}`),
    lastUserMessageAt: at.getTime(),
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
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 3, 15, 0));
  cloudWait.service = null;
  listed.chats = [
    chat("lisbon", "travel", new Date(2026, 11, 3, 10, 31)),
    chat("porto", "travel", new Date(2026, 10, 20)),
    chat("roses", "garden", new Date(2026, 10, 26)),
    chat("archived", "garden", new Date(2026, 11, 3, 12, 0), true),
  ];
});

afterEach(() => {
  vi.useRealTimers();
});

/** The page with its search held here, as its route holds it in the address. */
function SearchedProjectsPage() {
  const [q, setQ] = useState("");
  return <ProjectsPage onSearch={setQ} q={q} />;
}

async function show(projects: Project[], shell: Partial<WindowShell> = {}) {
  // Only the parts of the shell the page reads.
  const value = { projects, ...shell } as WindowShell;
  const result = await renderInBrowser(
    <ShellContext value={value}>
      <SearchedProjectsPage />
    </ShellContext>,
  );
  result.store.set(seedProjectWellsAtom, [{ id: "travel" }]);
  return result;
}

it("lists every live project, newest chat first, with its chats and the newest one's time", async () => {
  await show([TRAVEL, GARDEN, TAXES, OLD]);
  await expect.element(page.getByText("2 chats · 10:31 AM")).toBeVisible();

  expect(await ariaSnapshot(page.elementLocator(document.body)))
    .toMatchInlineSnapshot(`
    "- banner:
      - heading "Projects" [level=1]
      - button "New Project"
    - textbox "Search projects"
    - list "Projects":
      - listitem:
        - button "Travel 2 chats · 10:31 AM"
        - button "Unpin “Travel” from Sidebar" [pressed]
      - listitem:
        - button "Garden 1 chat · Nov 26"
        - button "Pin “Garden” to Sidebar"
      - listitem:
        - button "Taxes No chats yet"
        - button "Pin “Taxes” to Sidebar""
  `);
});

it("marks a project whose folder is not here", async () => {
  await show([
    TRAVEL,
    { ...GARDEN, folderMissing: "notFound" },
    { ...TAXES, folderMissing: "notOnThisComputer" },
  ]);
  await expect.element(page.getByText("Folder not found")).toBeVisible();

  expect(await ariaSnapshot(page.getByRole("list", { name: "Projects" })))
    .toMatchInlineSnapshot(`
    "- list "Projects":
      - listitem:
        - button "Travel 2 chats · 10:31 AM"
        - button "Unpin “Travel” from Sidebar" [pressed]
      - listitem:
        - button "Garden 1 chat · Nov 26 Folder not found"
        - button "Pin “Garden” to Sidebar"
      - listitem:
        - button "Taxes No chats yet Folder not on this computer"
        - button "Pin “Taxes” to Sidebar""
  `);
});

it("finds projects by name, and says when none match", async () => {
  await show([TRAVEL, GARDEN, TAXES]);
  const search = page.getByRole("textbox", { name: "Search projects" });

  await userEvent.fill(search, "gar");
  await expect.element(page.getByText("Garden")).toBeVisible();
  await expect.element(page.getByText("Travel")).not.toBeInTheDocument();

  await userEvent.fill(search, "boats");
  await userEvent.click(page.getByRole("button", { name: "Clear search" }));
  await expect.element(page.getByText("Travel")).toBeVisible();
});

it("opens a project's page on a press, and pins or unpins it by its pin", async () => {
  const openProject = vi.fn();
  const { store } = await show([TRAVEL, GARDEN], { openProject });

  await userEvent.click(page.getByRole("button", { name: /^Garden/ }));
  expect(openProject).toHaveBeenCalledWith("garden");

  await userEvent.click(
    page.getByRole("button", { name: "Pin “Garden” to Sidebar" }),
  );
  await userEvent.click(
    page.getByRole("button", { name: "Unpin “Travel” from Sidebar" }),
  );
  expect(store.get(projectWellsAtom)).toEqual([{ id: "garden" }]);
});

it("offers a new project when there are none", async () => {
  const newProject = vi.fn();
  await show([OLD], { newProject });

  expect(await ariaSnapshot(page.elementLocator(document.body)))
    .toMatchInlineSnapshot(`
    "- banner:
      - heading "Projects" [level=1]
      - button "New Project"
    - paragraph: No projects yet
    - paragraph: Use projects to keep chats, files, and instructions in one place."
  `);
  await userEvent.click(page.getByRole("button", { name: "New Project" }));
  expect(newProject).toHaveBeenCalled();
});

it("says it is waiting for the cloud service while projects may still arrive", async () => {
  cloudWait.service = "icloud-drive";
  await show([]);
  await expect
    .element(page.getByText("Waiting for iCloud Drive"))
    .toBeVisible();
  expect(page.getByText("No projects yet").query()).toBeNull();
});
