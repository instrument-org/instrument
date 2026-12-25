import { toast } from "@/client/lib/toast";
import type { ToastLine } from "@/client/lib/toast-list";
import { DeleteChatModal } from "@/client/components/studio-modals/delete-chat-modal";
import { renderWithProviders } from "@/tests/render";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { deleteChat, putChatBack, useDeleteChat } from "./delete-chat";

// `as`: as much of a row as deleting one reads.
const CHAT = vi.hoisted(
  () =>
    ({
      id: "2026-10-16-quiet-dishwashers",
      title: "Quiet dishwashers under $900",
    }) as Chat,
);

const {
  erase,
  putBack,
  running,
  session,
  tasks,
  toastWithUndo,
  withdrawUndoOffer,
} = vi.hoisted(() => ({
  erase:
    vi.fn<
      (input: { id: string }) => Promise<null | { epoch: string; rev: number }>
    >(),
  putBack: vi.fn<(input: { id: string }) => Promise<null>>(),
  running: vi.fn<(input: { id: string }) => Promise<unknown[]>>(),
  session: vi.fn<() => Promise<unknown>>(),
  tasks: vi.fn<(input: { id: string }) => Promise<unknown[]>>(),
  toastWithUndo:
    vi.fn<
      (
        message: string,
        offer: null | { journalIds: readonly string[]; undo: () => void },
        about: { line?: ToastLine },
      ) => void
    >(),
  withdrawUndoOffer: vi.fn<(id: string) => void>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      chats: {
        backgroundProcesses: { list: { call: running } },
        delete: { call: erase },
        // The whole list once, then nothing more.
        live: {
          rows: {
            call: async function* () {
              yield { epoch: "one", kind: "snapshot", rev: 1, rows: [CHAT] };
              await new Promise(() => undefined);
            },
          },
        },
        putBack: { call: putBack },
        session: { queryKey: () => ["session"] },
        tasks: { call: tasks },
      },
    },
  }),
}));

vi.mock("./undo-offers", () => ({ toastWithUndo, withdrawUndoOffer }));

beforeEach(() => {
  vi.clearAllMocks();
  putBack.mockResolvedValue(null);
  running.mockResolvedValue([]);
  tasks.mockResolvedValue([{ id: "task" }]);
  erase.mockResolvedValue(null);
});

describe("deleting a chat", () => {
  it("deletes the chat at once and offers Undo, which puts it back", async () => {
    const onDeleted = vi.fn();
    await deleteChat(new QueryClient(), CHAT, onDeleted);

    expect(erase).toHaveBeenCalledWith({ id: CHAT.id });
    expect(onDeleted).toHaveBeenCalled();
    const [message, offer, about] = toastWithUndo.mock.calls[0] ?? [];
    expect({ line: about?.line, message }).toMatchInlineSnapshot(`
      {
        "line": {
          "after": "and 1 task",
          "text": "Quiet dishwashers under $900",
        },
        "message": "Deleted the chat",
      }
    `);
    expect(putBack).not.toHaveBeenCalled();

    offer?.undo();

    await vi.waitFor(() => {
      expect(putBack).toHaveBeenCalledWith({ id: CHAT.id });
    });
  });

  it("has the chat out of the list until the list says it is gone, or it could not be deleted", async () => {
    const client = new QueryClient();
    const reading = new QueryObserver(client, chatListOptions()).subscribe(
      () => undefined,
    );
    const listed = () => client.getQueryData(chatListOptions().queryKey);
    await vi.waitFor(() => {
      expect(listed()).toEqual([CHAT]);
    });

    let fail: (error: Error) => void = () => undefined;
    erase.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    const failing = deleteChat(client, CHAT);
    expect(listed()).toEqual([]);
    fail(new Error("No space left on device"));
    await failing;
    expect(listed()).toEqual([CHAT]);

    erase.mockResolvedValueOnce({ epoch: "one", rev: 2 });
    await deleteChat(client, CHAT);
    expect(listed()).toEqual([]);
    reading();
  });

  it("takes the toast's Undo down once the chat is put back another way", async () => {
    await deleteChat(new QueryClient(), CHAT);
    await putChatBack(new QueryClient(), CHAT);

    const offered = toastWithUndo.mock.calls[0]?.[1]?.journalIds;
    expect(withdrawUndoOffer.mock.calls).toEqual([offered]);
  });

  it("says so where the chat could not be put back", async () => {
    putBack.mockRejectedValue(new Error("No space left on device"));
    const said = vi.spyOn(toast, "error");
    await putChatBack(new QueryClient(), CHAT);

    expect(said.mock.calls[0]?.[0]).toBe("Couldn’t put the chat back");
    expect(withdrawUndoOffer).not.toHaveBeenCalled();
  });

  it("keeps the chat's tab and offers no Undo where it could not be deleted", async () => {
    erase.mockRejectedValue(new Error("No space left on device"));
    const onDeleted = vi.fn();
    await deleteChat(new QueryClient(), CHAT, onDeleted);

    expect(onDeleted).not.toHaveBeenCalled();
    expect(toastWithUndo).not.toHaveBeenCalled();
  });

  it("has a tab on the chat read again whether it is deleted, once it is and once it is back", async () => {
    const client = new QueryClient();
    const reading = new QueryObserver(client, {
      queryFn: session,
      queryKey: ["session"],
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => undefined);
    session.mockResolvedValue({});
    await vi.waitFor(() => {
      expect(session).toHaveBeenCalledTimes(1);
    });

    await deleteChat(client, CHAT);
    await vi.waitFor(() => {
      expect(session).toHaveBeenCalledTimes(2);
    });
    await putChatBack(client, CHAT);
    await vi.waitFor(() => {
      expect(session).toHaveBeenCalledTimes(3);
    });
    reading();
  });

  it("ignores a second Delete while the first is on its way", async () => {
    const first = deleteChat(new QueryClient(), CHAT);
    await deleteChat(new QueryClient(), CHAT);
    await first;

    expect(erase).toHaveBeenCalledTimes(1);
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
      expect(erase).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Stop and Delete" }));
      await waitFor(() => {
        expect(erase).toHaveBeenCalledWith({ id: CHAT.id });
      });
    },
  );

  it("deletes an idle chat without asking", async () => {
    renderWithProviders(<DeleteButton chat={CHAT} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(erase).toHaveBeenCalledWith({ id: CHAT.id });
    });
    expect(screen.queryByText("Stop and delete the chat?")).toBeNull();
  });

  it.each([0, 1, 3])(
    "names the chat and counts its %i tasks",
    async (count) => {
      tasks.mockResolvedValue(Array.from({ length: count }, () => ({})));
      await deleteChat(new QueryClient(), CHAT);

      expect(toastWithUndo.mock.calls[0]?.[2].line).toMatchSnapshot();
    },
  );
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
