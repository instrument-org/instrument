// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat, type Project } from "@/client/components/window/chats";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { osConventions } from "@/client/lib/utils";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

const TRAVEL: Project = { created: new Date(1), id: "travel", name: "Travel" };
const GARDEN: Project = { created: new Date(2), id: "garden", name: "Garden" };
const TRAVEL_FOLDER: RPCOutput["files"]["projectFolderToTrash"] = {
  folder: "/Users/sam/Travel",
};
const EMPTY: Project = { created: new Date(3), id: "empty", name: "Empty" };

function chat(
  id: string,
  project: string,
  { archived = false }: { archived?: boolean } = {},
): Chat {
  return {
    archived,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-12-03-${id}`),
    lastUserMessageAt: 1,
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
    .getByRole("button", { name: /^Delete Project/ });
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

  await userEvent.click(folder);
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
