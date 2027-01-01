// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat, type Project } from "@/client/components/window/chats";
import { type ProjectDeleteChoice } from "@/client/components/window/use-delete-project";
import { resetDrafts } from "@/client/drafts/store";
import { type Draft } from "@/shared/drafts";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { osConventions } from "@/client/lib/utils";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type Schedule,
  StoreId,
} from "@instrument-org/workspace/client";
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
    schedule,
    working = false,
  }: { archived?: boolean; schedule?: Schedule; working?: boolean } = {},
): Chat {
  return {
    archived,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-12-03-${id}`),
    lastUserMessageAt: 1,
    messageCount: 0,
    project,
    ...(schedule && { schedule }),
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
  resetDrafts();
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

/** A chat in Travel not yet started. */
function draft(id: string, more: Partial<Draft> = {}): Draft {
  return {
    createdAt: 1,
    id,
    projectId: "travel",
    updatedAt: 1,
    words: id,
    ...more,
  };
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

it("offers the folder and the chats unchecked, and turns its button red once anything goes along", async () => {
  const sheet = await sheetFor(TRAVEL);
  await expect
    .element(sheet.getByRole("heading"))
    .toHaveTextContent("Delete “Travel”?");
  const folder = sheet.getByRole("checkbox", {
    name: `Also move “Travel” to the ${osConventions().trash}`,
  });
  const chats = sheet.getByRole("checkbox", {
    name: "Also delete its 3 chats, including 1 archived",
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
    .toHaveAttribute("data-variant", "destructive");
  await userEvent.click(chats);

  // The folder's path, under the box's words, is the box's to press too.
  await userEvent.click(sheet.getByText("Travel", { exact: true }).first());
  await expect.element(folder).not.toBeChecked();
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
  await settled();
  const chats = sheet.getByRole("checkbox", {
    name: "Also delete its 3 chats, including 1 archived",
  });
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");
  await expect
    .element(sheet.getByText("1 is still working."))
    .not.toBeInTheDocument();

  await userEvent.click(chats);
  await expect.element(sheet.getByText("1 is still working.")).toBeVisible();
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Stop and Delete Project");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "destructive");

  travelChats({ tokyoWorking: false });
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");
  await expect
    .element(sheet.getByText("1 is still working."))
    .not.toBeInTheDocument();

  travelChats({ tokyoWorking: true });
  await expect
    .element(confirmButton())
    .toHaveAccessibleName("Stop and Delete Project");
});

it("hands the delete the chats at work with the rest, and only the drafts of the project that show somewhere", async () => {
  deleteNow.mockClear();
  const sheet = await sheetFor(TRAVEL);
  resetDrafts([
    draft("hotel"),
    draft("emptied", { words: "" }),
    draft("closed starter", { prefilled: "closed starter" }),
    draft("reply", { chatId: ChatIdSchema.parse("2026-12-03-lisbon") }),
    draft("asked", { send: { device: "dev_PHONE000", stage: "asked" } }),
    draft("seeds", { projectId: "garden" }),
    draft("loose", { projectId: undefined }),
  ]);
  travelChats({ tokyoWorking: true });
  await userEvent.click(
    sheet.getByRole("checkbox", {
      name: "Also delete its 3 chats, including 1 archived",
    }),
  );
  await userEvent.click(
    sheet.getByRole("checkbox", { name: "Also delete its draft" }),
  );
  await userEvent.click(confirmButton());
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(deleteNow).toHaveBeenCalledExactlyOnceWith(
    { created: TRAVEL.created, id: "travel", name: "Travel" },
    {
      chats: [
        { id: "2026-12-03-lisbon", title: "lisbon" },
        { id: "2026-12-03-tokyo", title: "tokyo" },
        { id: "2026-12-03-oslo", title: "oslo" },
      ],
      drafts: ["hotel"],
      folderName: undefined,
      pauses: [],
    },
  );
});

it("offers the drafts of a project with no chats", async () => {
  const sheet = await sheetFor(EMPTY);
  resetDrafts([
    draft("hotel", { projectId: "empty" }),
    draft("packing", { projectId: "empty" }),
  ]);
  const box = sheet.getByRole("checkbox");
  await expect.element(box).toHaveAccessibleName("Also delete its 2 drafts");
  await expect.element(box).not.toBeChecked();
  await userEvent.click(box);
  await expect.element(confirmButton()).toHaveAccessibleName("Delete Project");
  await expect
    .element(confirmButton())
    .toHaveAttribute("data-variant", "destructive");
});

it.each([
  { chats: ["2026-12-03-roses"], drafts: [], press: "Also delete its chat" },
  { chats: [], drafts: ["seeds"], press: "Also delete its draft" },
])("takes only what is checked: $press", async ({ chats, drafts, press }) => {
  deleteNow.mockClear();
  const sheet = await sheetFor(GARDEN);
  resetDrafts([draft("seeds", { projectId: "garden" })]);
  await userEvent.click(sheet.getByRole("checkbox", { name: press }));
  await userEvent.click(confirmButton());
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  const [, choice] = deleteNow.mock.calls[0] ?? [];
  expect(choice?.chats.map(({ id }) => id)).toEqual(chats);
  expect(choice?.drafts).toEqual(drafts);
});

/** Every day at 8:00 AM, on some computer. */
function daily({ paused = false }: { paused?: boolean } = {}): Schedule {
  return {
    name: "Every day",
    paused,
    rule: {
      recurrenceRules: [{ frequency: "daily" }],
      start: "2026-12-01T08:00:00",
      timeZone: "UTC",
    },
    runsOn: DeviceIdSchema.parse("dev_MAC00000"),
  };
}

it("offers to pause the chats that run on a schedule, by name, and says what one left on does once the folder goes", async () => {
  deleteNow.mockClear();
  const sheet = await sheetFor(TRAVEL);
  sharedQueryClient.setQueryData(chatListOptions().queryKey, [
    chat("lisbon", "travel", { schedule: daily() }),
    chat("tokyo", "travel", { schedule: daily() }),
    chat("oslo", "travel", { archived: true, schedule: daily() }),
    chat("cairo", "travel", { schedule: daily({ paused: true }) }),
    chat("roses", "garden", { schedule: daily() }),
  ]);
  const pause = sheet.getByRole("checkbox", {
    name: "Also pause its 2 scheduled chats",
  });
  await expect.element(pause).toBeChecked();
  await expect.element(sheet.getByText("lisbon and tokyo")).toBeVisible();

  // Deleting the chats takes the box away and counts them in its own.
  await userEvent.click(
    sheet.getByRole("checkbox", {
      name: "Also delete its 4 chats, including 1 archived",
    }),
  );
  await expect.element(pause).not.toBeInTheDocument();
  await userEvent.click(
    sheet.getByRole("checkbox", {
      name: "Also delete its 4 chats, including 2 scheduled and 1 archived",
    }),
  );

  await userEvent.click(
    sheet.getByRole("checkbox", {
      name: `Also move “Travel” to the ${osConventions().trash}`,
    }),
  );
  await expect.element(sheet.getByText("lisbon and tokyo")).toBeVisible();
  await userEvent.click(pause);
  await expect
    .element(
      sheet.getByText("They’ll keep running without the project’s folder."),
    )
    .toBeVisible();
  await userEvent.click(pause);
  await userEvent.click(confirmButton());
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(deleteNow.mock.calls.map(([, choice]) => choice)).toEqual([
    {
      chats: [],
      drafts: [],
      folderName: "Travel",
      pauses: [
        { id: "2026-12-03-lisbon", title: "lisbon" },
        { id: "2026-12-03-tokyo", title: "tokyo" },
      ],
    },
  ]);
});
