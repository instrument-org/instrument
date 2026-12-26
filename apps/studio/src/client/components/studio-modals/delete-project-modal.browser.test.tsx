// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat, type Project } from "@/client/components/window/chats";
import { type ProjectDeleteChoice } from "@/client/components/window/use-delete-project";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { osConventions } from "@/client/lib/utils";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

const { deleteNow } = vi.hoisted(() => ({
  deleteNow:
    vi.fn<
      (
        project: Pick<Project, "id" | "name">,
        choice: ProjectDeleteChoice,
      ) => void
    >(),
}));

// The delete itself is `use-delete-project`'s: here, what the sheet hands it.
vi.mock(
  "@/client/components/window/use-delete-project",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/client/components/window/use-delete-project")
    >()),
    useDeleteProjectNow: () => deleteNow,
  }),
);

const TRAVEL: Project = { created: new Date(1), id: "travel", name: "Travel" };
const GARDEN: Project = { created: new Date(2), id: "garden", name: "Garden" };
const TRAVEL_FOLDER: RPCOutput["files"]["projectFolderToTrash"] = {
  folder: "/Users/sam/Travel",
};
const EMPTY: Project = { created: new Date(3), id: "empty", name: "Empty" };

function chat(
  id: string,
  project: string,
  {
    archived = false,
    working = false,
  }: { archived?: boolean; working?: boolean } = {},
): Chat {
  return {
    archived,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-12-03-${id}`),
    lastUserMessageAt: 1,
    messageCount: 0,
    project,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title: id,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working,
  };
}

/**
 * The window with three projects: Travel, whose folder may go to the Trash,
 * with two chats and an archived one; Garden, whose folder main refuses
 * (another project's, say), with one chat; Empty, with no chats and no
 * answer yet about its folder. Then the sheet for `project`.
 */
async function sheetFor(project: Project) {
  await renderAppWindow();
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    TRAVEL,
    GARDEN,
    EMPTY,
  ]);
  sharedQueryClient.setQueryData(chatListOptions().queryKey, [
    chat("lisbon", "travel"),
    chat("tokyo", "travel"),
    chat("oslo", "travel", { archived: true }),
    chat("roses", "garden"),
  ]);
  sharedQueryClient.setQueryData(
    rpcClient.files.projectFolderToTrash.queryKey({
      input: { projectId: "travel" },
    }),
    TRAVEL_FOLDER,
  );
  sharedQueryClient.setQueryData(
    rpcClient.files.projectFolderToTrash.queryKey({
      input: { projectId: "garden" },
    }),
    null,
  );
  getDefaultStore().set(deleteProjectModalAtom, { project });
  await settled();
  return page.getByRole("alertdialog");
}

/** The sheet's confirm button, by whichever words it wears. */
function confirmButton() {
  return page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^(Stop and )?Delete Project/ });
}

/** Travel's chats in the list, Tokyo's turn running or not. */
function travelChats({ tokyoWorking }: { tokyoWorking: boolean }) {
  sharedQueryClient.setQueryData(chatListOptions().queryKey, [
    chat("lisbon", "travel"),
    chat("tokyo", "travel", { working: tokyoWorking }),
    chat("oslo", "travel", { archived: true }),
    chat("roses", "garden"),
  ]);
}

it("names what goes with the project on its button, and turns it red once anything does", async () => {
  const sheet = await sheetFor(TRAVEL);
  await expect
    .element(sheet.getByRole("heading"))
    .toHaveTextContent("Delete “Travel”?");
  const folder = sheet.getByRole("checkbox", {
    name: `Also move “Travel” to the ${osConventions().trash}`,
  });
  const chats = sheet.getByRole("checkbox", {
    name: "Also delete its 2 chats",
  });
  await expect.element(folder).not.toBeChecked();
  await expect.element(chats).not.toBeChecked();
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "default");

  await userEvent.click(folder);
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Delete Project and Folder");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "destructive");

  await userEvent.click(chats);
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Delete Project, Folder and Chats");

  // The folder's path, under the box's words, is the box's to press too.
  await userEvent.click(sheet.getByText("Travel", { exact: true }).first());
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Delete Project and Chats");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "destructive");

  await userEvent.click(chats);
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "default");
});

it("offers no folder main refuses, and counts a single chat as its chat", async () => {
  const sheet = await sheetFor(GARDEN);
  await expect
    .element(sheet.getByRole("checkbox"))
    .toHaveAccessibleName("Also delete its chat");
  expect(sheet.getByRole("checkbox").elements()).toHaveLength(1);
});

it("offers nothing more for a project with no chats and no folder offered, and Cancel closes it", async () => {
  const sheet = await sheetFor(EMPTY);
  await expect.element(sheet).toBeVisible();
  expect(sheet.getByRole("checkbox").elements()).toHaveLength(0);
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");

  await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(getDefaultStore().get(deleteProjectModalAtom)).toBeNull();
});

it("says a chat going with the project is at work, and leads its button with Stop and, as the state moves", async () => {
  const sheet = await sheetFor(TRAVEL);
  travelChats({ tokyoWorking: true });
  const chats = sheet.getByRole("checkbox", {
    name: "Also delete its 2 chats",
  });
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");
  await expect
    .element(sheet.getByText("1 is still working."))
    .not.toBeInTheDocument();

  await userEvent.click(chats);
  await expect.element(sheet.getByText("1 is still working.")).toBeVisible();
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Stop and Delete Project and Chats");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "destructive");

  await userEvent.click(
    sheet.getByRole("checkbox", {
      name: `Also move “Travel” to the ${osConventions().trash}`,
    }),
  );
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Stop and Delete Project, Folder and Chats");

  travelChats({ tokyoWorking: false });
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Delete Project, Folder and Chats");
  await expect
    .element(sheet.getByText("1 is still working."))
    .not.toBeInTheDocument();

  travelChats({ tokyoWorking: true });
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Stop and Delete Project, Folder and Chats");
});

it("says the chats' working files go too, where the person was handed one of them", async () => {
  const sheet = await sheetFor(TRAVEL);
  travelChats({ tokyoWorking: true });
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.workFoldersWithOnlyCopies.queryKey({
      input: {
        ids: ["lisbon", "tokyo"].map((id) =>
          ChatIdSchema.parse(`2026-12-03-${id}`),
        ),
      },
    }),
    // `as`: a path as main sends one.
    [
      "/work/tokyo",
    ] as RPCOutput["workspace"]["chats"]["workFoldersWithOnlyCopies"],
  );
  const line = sheet.getByText(
    "1 is still working. Their working files will be deleted too.",
  );
  await expect.element(line).not.toBeInTheDocument();
  await userEvent.click(
    sheet.getByRole("checkbox", { name: "Also delete its 2 chats" }),
  );
  await expect.element(line).toBeVisible();
});

it("hands the chats at work to the delete with the rest, which stops them as it trashes them", async () => {
  deleteNow.mockClear();
  const sheet = await sheetFor(TRAVEL);
  travelChats({ tokyoWorking: true });
  await userEvent.click(
    sheet.getByRole("checkbox", { name: "Also delete its 2 chats" }),
  );
  await userEvent.click(confirmButton());
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(deleteNow).toHaveBeenCalledExactlyOnceWith(
    { created: TRAVEL.created, id: "travel", name: "Travel" },
    {
      chats: [
        { id: "2026-12-03-lisbon", title: "lisbon" },
        { id: "2026-12-03-tokyo", title: "tokyo" },
      ],
      folderName: undefined,
    },
  );
});
