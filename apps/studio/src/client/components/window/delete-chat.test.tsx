import { deletedChatsAtom } from "@/client/atoms/deleted-chats";
import { DeleteChatModal } from "@/client/components/studio-modals/delete-chat-modal";
import { lineText, type Toast, toastList } from "@/client/lib/toast-list";
import { LinkClosedError } from "@/client/rpc/host-link";
import { renderWithProviders } from "@/tests/render";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { withResolvers } from "radashi";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { deleteChat, useDeleteChat } from "./delete-chat";

// `as`: as much of a row as deleting one reads.
const CHAT = vi.hoisted(
  () =>
    ({
      id: "2026-10-16-quiet-dishwashers",
      title: "Quiet dishwashers under $900",
    }) as Chat,
);

interface Deleted {
  deleted: string[];
  failed: string[];
  listed: null | { epoch: string; rev: number };
  offer?: string;
}

const {
  cutOff,
  deleteIds,
  held,
  onlyCopies,
  running,
  showInFolder,
  undoDelete,
} = vi.hoisted(() => ({
  /** How many of the next holds of an offer the workspace's run ends under before it answers. */
  cutOff: { holds: 0 },
  deleteIds: vi.fn<(input: { ids: string[] }) => Promise<Deleted>>(),
  /** Each offer the window holds open, with what ends it on main's side. */
  held: new Map<string, { end: () => void }>(),
  /** The work folders with a file the person was handed that is nowhere else. */
  onlyCopies: vi.fn<() => Promise<string[]>>(),
  running: vi.fn<() => Promise<unknown[]>>(),
  showInFolder: vi.fn<(folder: string) => void>(),
  undoDelete:
    vi.fn<
      (input: {
        chats: string[];
        offer: string;
      }) => Promise<{ failed: string[]; listed: null }>
    >(),
}));

vi.mock("@/client/lib/show-in-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/show-in-files")>()),
  showInFolder,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: {
        backgroundProcesses: { list: { call: running } },
        delete: { call: deleteIds },
        live: {
          // The whole list once, then nothing more.
          rows: {
            call: async function* () {
              yield { epoch: "one", kind: "snapshot", rev: 1, rows: [CHAT] };
              await new Promise(() => undefined);
            },
          },
          undoOffer: {
            call: (
              { offer }: { offer: string },
              { signal }: { signal: AbortSignal },
            ) => {
              if (cutOff.holds > 0) {
                cutOff.holds -= 1;
                return Promise.reject(new LinkClosedError());
              }
              return Promise.resolve(
                (async function* () {
                  // An aborted request never reaches main.
                  signal.throwIfAborted();
                  const over = new Promise<void>((end) => {
                    held.set(offer, { end });
                    signal.addEventListener("abort", () => {
                      end();
                    });
                  });
                  yield { stands: true };
                  await over;
                  held.delete(offer);
                })(),
              );
            },
          },
        },
        tasks: { call: () => Promise.resolve([{}]) },
        undoDelete: { call: undoDelete },
        workFoldersWithOnlyCopies: { call: onlyCopies },
      },
    },
  }),
}));

/** The toasts up now, newest first, by what they say. */
const up = () => toastList.getToasts().filter((each) => !each.leaving);
const says = () => up().map(({ title }) => title);
const press = (toast: Toast | undefined) => {
  const action = toast?.action;
  if (typeof action !== "object" || action === null || !("onClick" in action)) {
    throw new Error("The toast has no button");
  }
  Reflect.apply(action.onClick, undefined, []);
  // As the toaster takes it down after its own button.
  toastList.remove(toast?.id ?? "");
};
const isGone = () => getDefaultStore().get(deletedChatsAtom).has(CHAT.id);

/** A window reading the chat list. */
async function listing() {
  const client = new QueryClient();
  new QueryObserver(client, chatListOptions()).subscribe(() => undefined);
  const listed = () => client.getQueryData(chatListOptions().queryKey);
  await vi.waitFor(() => {
    expect(listed()).toEqual([CHAT]);
  });
  return { client, listed };
}

const went: Deleted = {
  deleted: [CHAT.id],
  failed: [],
  listed: { epoch: "one", rev: 2 },
  offer: "offer",
};

beforeEach(() => {
  vi.clearAllMocks();
  for (const { id } of up()) {
    toastList.remove(id);
  }
  held.clear();
  cutOff.holds = 0;
  getDefaultStore().set(deletedChatsAtom, new Map());
  onlyCopies.mockResolvedValue([]);
  running.mockResolvedValue([]);
  deleteIds.mockResolvedValue(went);
  undoDelete.mockResolvedValue({ failed: [], listed: null });
});

describe("deleting a chat", () => {
  it("takes its row and its tabs away and offers Undo before main has answered", async () => {
    const { client, listed } = await listing();
    const answer = withResolvers<Deleted>();
    deleteIds.mockReturnValue(answer.promise);
    void deleteChat(client, CHAT);

    await vi.waitFor(() => {
      expect(says()).toEqual(["Deleted the chat"]);
    });
    const [{ line } = {}] = up();
    expect(line && lineText(line)).toBe(
      "Quiet dishwashers under $900 and 1 task",
    );
    expect(listed()).toEqual([]);
    expect(isGone()).toBe(true);
  });

  it("brings it all back, and says so, where it could not be deleted", async () => {
    const { client, listed } = await listing();
    deleteIds.mockRejectedValueOnce(new Error("No space left on device"));
    await deleteChat(client, CHAT);

    expect(says()).toEqual(["Couldn’t delete the chat"]);
    expect(listed()).toEqual([CHAT]);
    expect(isGone()).toBe(false);

    press(up()[0]);
    await vi.waitFor(() => {
      expect(says()).toEqual(["Deleted the chat"]);
    });
  });

  it("is undone by a press that comes before main has answered", async () => {
    const answer = withResolvers<Deleted>();
    deleteIds.mockReturnValue(answer.promise);
    void deleteChat(new QueryClient(), CHAT);
    await vi.waitFor(() => {
      expect(up()).toHaveLength(1);
    });
    press(up()[0]);
    answer.resolve(went);

    await vi.waitFor(() => {
      expect(undoDelete).toHaveBeenCalledWith({
        chats: [CHAT.id],
        offer: "offer",
      });
      expect(isGone()).toBe(false);
    });
  });

  it("tells main its Undo is over as the toast goes, one that went before main had answered too", async () => {
    await deleteChat(new QueryClient(), CHAT);
    await vi.waitFor(() => {
      expect(held.has("offer")).toBe(true);
    });
    toastList.runOut(up()[0]?.id ?? "");
    await vi.waitFor(() => {
      expect(held.has("offer")).toBe(false);
    });

    getDefaultStore().set(deletedChatsAtom, new Map());
    const answer = withResolvers<Deleted>();
    deleteIds.mockReturnValue(answer.promise);
    void deleteChat(new QueryClient(), CHAT);
    await vi.waitFor(() => {
      expect(up()).toHaveLength(1);
    });
    toastList.dismiss(up()[0]?.id);
    const heard = vi.spyOn(held, "set");
    answer.resolve({ ...went, offer: "later" });
    await vi.waitFor(() => {
      expect(heard).toHaveBeenCalledWith("later", expect.anything());
      expect(held.has("later")).toBe(false);
    });
  });

  it("takes its toast down once main will take no Undo", async () => {
    await deleteChat(new QueryClient(), CHAT);
    await vi.waitFor(() => {
      expect(held.has("offer")).toBe(true);
    });
    expect(up()).toHaveLength(1);
    held.get("offer")?.end();
    await vi.waitFor(() => {
      expect(up()).toEqual([]);
    });
  });

  it("offers another try, for as long as main keeps the chat, where it could not be restored", async () => {
    undoDelete.mockResolvedValueOnce({ failed: [CHAT.id], listed: null });
    await deleteChat(new QueryClient(), CHAT);
    press(up()[0]);
    await vi.waitFor(() => {
      expect(says()).toEqual(["Couldn’t restore the chat"]);
      expect(held.has("offer")).toBe(true);
    });
    expect(isGone()).toBe(true);
    press(up()[0]);
    await vi.waitFor(() => {
      expect(isGone()).toBe(false);
    });
  });

  it("asks the workspace's next run, saying nothing, where the one it reached ended under a delete or its Undo", async () => {
    deleteIds.mockRejectedValueOnce(new LinkClosedError());
    undoDelete.mockRejectedValueOnce(new LinkClosedError());
    await deleteChat(new QueryClient(), CHAT);
    expect(says()).toEqual(["Deleted the chat"]);
    expect(isGone()).toBe(true);

    press(up()[0]);
    await vi.waitFor(() => {
      expect(isGone()).toBe(false);
    });
    expect(says()).toEqual([]);
  });

  it("keeps its Undo up, held by the workspace's next run, where the one it reached ended before it held it", async () => {
    cutOff.holds = 1;
    await deleteChat(new QueryClient(), CHAT);
    await vi.waitFor(() => {
      expect(held.has("offer")).toBe(true);
    });
    expect(says()).toEqual(["Deleted the chat"]);
  });

  it("does nothing for a chat already deleted", async () => {
    const first = deleteChat(new QueryClient(), CHAT);
    await deleteChat(new QueryClient(), CHAT);
    await first;

    expect(deleteIds).toHaveBeenCalledTimes(1);
    expect(up()).toHaveLength(1);
  });

  it.each([
    { chat: { ...CHAT, working: true }, why: "is working" },
    { chat: CHAT, running: [{ id: "server" }], why: "left a server running" },
  ])(
    "asks before deleting a chat that $why",
    async ({ chat, running: left = [] }) => {
      running.mockResolvedValue(left);
      renderWithProviders(<DeleteButton chat={chat} />);
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));

      await screen.findByText("Stop and delete the chat?");
      expect(deleteIds).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Stop and Delete" }));
      await waitFor(() => {
        expect(deleteIds).toHaveBeenCalledWith({ ids: [CHAT.id] });
      });
    },
  );

  it.each([
    { chat: CHAT, button: "Delete Chat" },
    { chat: { ...CHAT, working: true }, button: "Stop and Delete Chat" },
  ])(
    "says the working files go too where the person was handed one of them, and shows them: $button",
    async ({ button, chat }) => {
      onlyCopies.mockResolvedValue(["/work/dishwashers"]);
      renderWithProviders(<DeleteButton chat={chat} />);
      const choose = (name: string) => {
        fireEvent.click(screen.getByRole("button", { name }));
      };
      choose("Delete");
      await screen.findByText(/Its working files will be deleted too\./u);

      choose("Show Working Files");
      expect(showInFolder).toHaveBeenCalledWith("/work/dishwashers", {
        kind: "folder",
      });
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(deleteIds).not.toHaveBeenCalled();

      choose("Delete");
      await screen.findByRole("alertdialog");
      choose(button);
      await waitFor(() => {
        expect(deleteIds).toHaveBeenCalledWith({ ids: [CHAT.id] });
      });
    },
  );

  it("deletes an idle chat without asking, and without waiting to hear of its working files", async () => {
    onlyCopies.mockReturnValue(new Promise(() => undefined));
    renderWithProviders(<DeleteButton chat={CHAT} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(deleteIds).toHaveBeenCalledWith({ ids: [CHAT.id] });
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

function DeleteButton({ chat }: { chat: Chat }) {
  const deleteIt = useDeleteChat();
  return (
    <>
      <button
        onClick={() => {
          deleteIt(chat);
        }}
        type="button"
      >
        Delete
      </button>
      <DeleteChatModal />
    </>
  );
}
