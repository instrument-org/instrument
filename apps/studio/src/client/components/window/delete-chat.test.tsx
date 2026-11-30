import { type ChatId } from "@instrument-org/workspace/client";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { deleteChat, tasksGoneLine } from "./delete-chat";

const { putBack, tasks, toastWithUndo, trash } = vi.hoisted(() => ({
  putBack: vi.fn<(input: { id: string; putBack: string[] }) => Promise<null>>(),
  tasks: vi.fn<(input: { id: string }) => Promise<unknown[]>>(),
  toastWithUndo:
    vi.fn<
      (
        message: string,
        offer: null | { journalIds: readonly string[]; undo: () => void },
        options: { description?: string },
      ) => void
    >(),
  trash:
    vi.fn<
      (input: { id: string }) => Promise<{ at: null; putBack: null | string[] }>
    >(),
}));

vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    workspace: {
      chats: {
        putBack: { call: putBack },
        session: { queryKey: () => ["session"] },
        tasks: { call: tasks },
        trash: { call: trash },
      },
    },
  },
}));

vi.mock("./undo-offers", () => ({ toastWithUndo }));

const CHAT = {
  id: "2026-10-16-quiet-dishwashers" as ChatId,
  title: "Quiet dishwashers under $900",
} as Chat;

beforeEach(() => {
  vi.clearAllMocks();
  putBack.mockResolvedValue(null);
  tasks.mockResolvedValue([{ id: "task" }]);
  trash.mockResolvedValue({ at: null, putBack: ["records", "work"] });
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
    trash.mockResolvedValue({ at: null, putBack: null });
    await deleteChat(new QueryClient(), CHAT);

    expect(toastWithUndo.mock.calls[0]?.[1]).toBeNull();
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
