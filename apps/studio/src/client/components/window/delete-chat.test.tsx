import { DeleteChatModal } from "@/client/components/studio-modals/delete-chat-modal";
import { renderWithProviders } from "@/tests/render";
import { type ChatId } from "@instrument-org/workspace/client";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { deleteChat, tasksGoneLine, useDeleteChat } from "./delete-chat";

const { putBack, running, tasks, toastWithUndo, trash } = vi.hoisted(() => ({
  putBack: vi.fn<(input: { id: string; putBack: string[] }) => Promise<null>>(),
  running: vi.fn<(input: { id: string }) => Promise<unknown[]>>(),
  tasks: vi.fn<(input: { id: string }) => Promise<unknown[]>>(),
  toastWithUndo:
    vi.fn<
      (
        message: string,
        offer: null | { journalIds: readonly string[]; undo: () => void },
        options: { description?: string },
      ) => void
    >(),
  trash: vi.fn<
    (input: { id: string }) => Promise<{
      at: null;
      isGone: boolean;
      putBack: null | string[];
    }>
  >(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: {
        backgroundProcesses: { list: { call: running } },
        putBack: { call: putBack },
        session: { queryKey: () => ["session"] },
        tasks: { call: tasks },
        trash: { call: trash },
      },
    },
  }),
}));

vi.mock("./undo-offers", () => ({ toastWithUndo }));

const CHAT = {
  id: "2026-10-16-quiet-dishwashers" as ChatId,
  title: "Quiet dishwashers under $900",
} as Chat;

beforeEach(() => {
  vi.clearAllMocks();
  putBack.mockResolvedValue(null);
  running.mockResolvedValue([]);
  tasks.mockResolvedValue([{ id: "task" }]);
  trash.mockResolvedValue({
    at: null,
    isGone: false,
    putBack: ["records", "work"],
  });
});

describe("deleting a chat", () => {
  it("moves the chat to the trash at once and offers Undo", async () => {
    const onDeleted = vi.fn();
    await deleteChat(new QueryClient(), CHAT, onDeleted);

    expect(trash).toHaveBeenCalledWith({ id: CHAT.id });
    expect(onDeleted).toHaveBeenCalled();
    const [message, offer, options] = toastWithUndo.mock.calls[0] ?? [];
    expect({ message, options }).toMatchInlineSnapshot(`
      {
        "message": "Moved “Quiet dishwashers under $900” to the Trash",
        "options": {
          "description": "The task it started went too.",
        },
      }
    `);
    expect(offer?.journalIds).toEqual(["records", "work"]);
  });

  it("says a private chat is deleted, never that it is in the Trash", async () => {
    trash.mockResolvedValue({ at: null, isGone: true, putBack: null });
    await deleteChat(new QueryClient(), CHAT);
    expect(toastWithUndo.mock.calls[0]?.slice(0, 2)).toEqual([
      "Deleted “Quiet dishwashers under $900”",
      null,
    ]);
  });

  it("puts the chat back from the Trash on Undo", async () => {
    await deleteChat(new QueryClient(), CHAT);
    toastWithUndo.mock.calls[0]?.[1]?.undo();

    await vi.waitFor(() => {
      expect(putBack).toHaveBeenCalledWith({
        id: CHAT.id,
        putBack: ["records", "work"],
      });
    });
  });

  it("offers no Undo for a chat that can't come back", async () => {
    trash.mockResolvedValue({ at: null, isGone: false, putBack: null });
    await deleteChat(new QueryClient(), CHAT);

    expect(toastWithUndo.mock.calls[0]?.[1]).toBeNull();
  });

  it("ignores a second Delete while the first is still trashing", async () => {
    const first = deleteChat(new QueryClient(), CHAT);
    await deleteChat(new QueryClient(), CHAT);
    await first;

    expect(trash).toHaveBeenCalledTimes(1);
    expect(toastWithUndo).toHaveBeenCalledTimes(1);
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
      expect(trash).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Stop and Delete" }));
      await waitFor(() => {
        expect(trash).toHaveBeenCalledWith({ id: CHAT.id });
      });
    },
  );

  it("deletes an idle chat without asking", async () => {
    renderWithProviders(<DeleteButton chat={CHAT} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(trash).toHaveBeenCalledWith({ id: CHAT.id });
    });
    expect(screen.queryByText("Stop and delete the chat?")).toBeNull();
  });

  it("says what went of the chat's tasks", () => {
    expect([0, 1, 3].map(tasksGoneLine)).toMatchInlineSnapshot(`
      [
        undefined,
        "The task it started went too.",
        "The 3 tasks it started went too.",
      ]
    `);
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
