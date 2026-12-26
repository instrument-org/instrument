import type { ToastKind, ToastOptions } from "@/client/lib/toast-list";
import { deletedChatsAtom } from "@/client/atoms/deleted-chats";
import { getDefaultStore } from "jotai";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { withResolvers } from "radashi";
import { beforeEach, expect, it, vi } from "vitest";

const { answers, shown } = vi.hoisted(() => ({
  answers: new Map<string, (input: unknown) => unknown>(),
  shown: [] as { data: ToastOptions | undefined; title: unknown }[],
}));

vi.mock("@/client/lib/toast-list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/toast-list")>()),
  toastList: {
    dismiss: vi.fn(),
    show: (_kind: ToastKind, title: unknown, data?: ToastOptions) => {
      shown.push({ data, title });
      return shown.length;
    },
  },
}));

vi.mock("@/client/rpc/client", async () => {
  const answer = (route: string, input: unknown) => answers.get(route)?.(input);
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
      {},
      { call: answer, mutate: answer },
    ),
  };
});

const { lineText } = await import("@/client/lib/toast-list");
const { useDeleteProjectNow } = await import("./use-delete-project");

const CHATS = ["Lisbon", "Tokyo", "Oslo"].map((title) => ({
  id: ChatIdSchema.parse(`2026-12-03-${title.toLowerCase()}`),
  title,
}));

const refuse = () => {
  throw new Error("in use");
};

/** The toast whose title is `title`, once it shows, with its line as text. */
async function toastSaying(title: string) {
  const found = await waitFor(() => {
    const each = shown.find((one) => one.title === title);
    expect(shown.map((one) => one.title)).toContain(title);
    return each;
  });
  const line = found?.data?.line;
  return {
    action: found?.data?.action,
    description: found?.data?.description,
    line: line && lineText(line),
  };
}

function deleteTravel({ folderName }: { folderName?: string } = {}) {
  const client = new QueryClient();
  const { result } = renderHook(() => useDeleteProjectNow(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  result.current(
    { id: "travel", name: "Travel" },
    { chats: CHATS, folderName },
  );
}

/** Main's answer to a delete of every chat but one whose id has `kept` in it. */
function deletesAllBut(kept?: string) {
  answers.set("workspace.chats.delete", (input) => {
    // `as`: what the route takes.
    const { ids } = input as { ids: string[] };
    const failed = ids.filter((id) => kept !== undefined && id.includes(kept));
    return {
      deleted: ids.filter((id) => !failed.includes(id)),
      failed,
      listed: null,
      offer: "offer",
    };
  });
}

/** Presses the toast's Undo. */
async function undo(title: string) {
  const { action } = await toastSaying(title);
  if (typeof action !== "object" || action === null || !("onClick" in action)) {
    throw new Error("The toast has no Undo");
  }
  Reflect.apply(action.onClick, undefined, []);
}

beforeEach(() => {
  getDefaultStore().set(deletedChatsAtom, new Map());
  shown.length = 0;
  answers.clear();
  answers.set("workspace.projects.retire", () => null);
  answers.set("workspace.projects.restore", () => null);
});

it("deletes the chats in one, under one toast that is up before main has answered", async () => {
  const asked = vi.fn(() => new Promise(() => undefined));
  answers.set("workspace.chats.delete", asked);
  deleteTravel();
  await toastSaying("Deleted “Travel” and 3 chats");
  expect(asked.mock.calls).toEqual([[{ ids: CHATS.map(({ id }) => id) }]]);
});

it("names the first chat that would not delete, and how many more", async () => {
  answers.set("workspace.chats.delete", refuse);
  deleteTravel();
  expect(await toastSaying("Couldn’t delete 3 chats")).toMatchObject({
    line: "Lisbon and 2 more",
  });
});

it("says which chat stayed, and that the folder did", async () => {
  answers.set("files.trashProjectFolder", refuse);
  deletesAllBut("oslo");
  deleteTravel({ folderName: "Travel" });
  expect(await toastSaying("Couldn’t delete a chat")).toMatchObject({
    line: "Oslo",
  });
  await waitFor(() => {
    expect(String(shown.at(-1)?.title)).toMatch(/^Couldn’t move the folder/);
  });
});

it("restores the project, its chats and its folder with one Undo, the folder once it is in the Trash", async () => {
  deletesAllBut();
  const trashed = withResolvers<{ journalId: string }>();
  answers.set("files.trashProjectFolder", () => trashed.promise);
  const restored: string[] = [];
  for (const route of [
    "workspace.projects.restore",
    "workspace.chats.undoDelete",
    "files.undo",
  ]) {
    answers.set(route, () => {
      restored.push(route);
      return { failed: [], listed: null };
    });
  }
  deleteTravel({ folderName: "Travel" });
  await undo("Deleted “Travel” and 3 chats");
  await waitFor(() => {
    expect(restored).toEqual([
      "workspace.projects.restore",
      "workspace.chats.undoDelete",
    ]);
  });
  trashed.resolve({ journalId: "folder" });
  await waitFor(() => {
    expect(restored.at(-1)).toBe("files.undo");
  });
});

it("says once which chats Undo could not restore", async () => {
  deletesAllBut();
  answers.set("workspace.chats.undoDelete", () => ({
    failed: CHATS.slice(1).map(({ id }) => id),
    listed: null,
  }));
  deleteTravel();
  await undo("Deleted “Travel” and 3 chats");
  expect(await toastSaying("Couldn’t restore 2 chats")).toMatchObject({
    line: "Tokyo and 1 more",
  });
});
