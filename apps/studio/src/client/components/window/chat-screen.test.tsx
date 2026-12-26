import { rpcClient } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { sleep } from "radashi";
import { type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { ChatScreen } from "./chat-screen";
import { deletedChatTitlesAtom } from "./use-chat-chrome";

const { list, putBack, session } = vi.hoisted(() => ({
  list: { chats: [] as { id: string; sessionId: string; title: string }[] },
  putBack: vi.fn<(input: { id: string }) => Promise<null>>(),
  session: vi.fn<() => unknown>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    { workspace: { chats: { putBack: { call: putBack } } } },
    {
      query: (route) =>
        route === "workspace.chats.session"
          ? session()
          : // No model picked, and nothing said of the chat but that it is there.
            route.startsWith("workspace.chats.live.")
            ? {}
            : route === "workspaces.folder"
              ? { path: "/Users/mac-user/Instrument" }
              : undefined,
    },
  ),
}));

vi.mock("./chat-list-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-list-query")>()),
  chatListOptions: () =>
    queryOptions({
      queryFn: () => Promise.resolve(list.chats),
      queryKey: ["chat-list"],
    }),
}));

// The conversation and the transcript to read, by what stands under each.
vi.mock("@/client/components/task/chat", () => ({
  ChatConversation: () => <p>Reply box</p>,
}));
vi.mock("./child-tasks", () => ({
  ChildTranscript: ({
    foot,
    sessionId,
  }: {
    foot?: ReactNode;
    sessionId: string;
  }) => (
    <div>
      <p>{`Transcript of ${sessionId}`}</p>
      {foot}
    </div>
  ),
}));

vi.mock("./context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./context")>()),
  useWindow: () => ({}),
}));

const CHAT = ChatIdSchema.parse("2026-12-03-plum-jam");
const SESSION = StoreId.newSessionId();
const LISTED = { id: CHAT, sessionId: SESSION, title: "Plum jam" };
const DELETED = {
  deleted: { sessionId: SESSION, title: "Plum jam" },
  sessionId: null,
};

const onGone = vi.fn();

/** The window's chat list as it stands from now on. */
async function lists(client: QueryClient, chats: (typeof LISTED)[]) {
  await act(async () => {
    client.setQueryData(["chat-list"], chats);
    // The library tells its readers a timer later.
    await sleep(0);
  });
}

function open() {
  return renderWithProviders(
    <ChatScreen
      chatId={CHAT}
      isUp
      onGone={onGone}
      sendContext={() => Promise.resolve(undefined)}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  putBack.mockResolvedValue(null);
  list.chats = [];
});

it("shows a deleted chat to read, with Put Back where the reply box was until it is back", async () => {
  session.mockReturnValue(DELETED);
  const { store } = open();

  await screen.findByText(`Transcript of ${SESSION}`);
  expect(screen.getByText("This chat is deleted.")).toBeDefined();
  expect(screen.queryByText("Reply box")).toBeNull();
  // The tab strip and the head name it from here, since the list does not.
  expect(store.get(deletedChatTitlesAtom).get(CHAT)).toBe("Plum jam");

  session.mockReturnValue({ sessionId: SESSION });
  fireEvent.click(screen.getByRole("button", { name: "Put Back" }));

  await screen.findByText("Reply box");
  expect(putBack).toHaveBeenCalledWith({ id: CHAT });
});

it("keeps the tab of a chat another computer deleted, though it was read here before as one that was not", async () => {
  session.mockReturnValue({ sessionId: SESSION });
  const { queryClient } = open();
  await screen.findByText("Reply box");
  // What calling a chat gone would wait for is known already.
  await queryClient.prefetchQuery(rpcClient.workspaces.folder.queryOptions());
  // It gets a row, so its session is no longer asked for.
  await lists(queryClient, [LISTED]);

  session.mockReturnValue(DELETED);
  await lists(queryClient, []);

  await screen.findByText("This chat is deleted.");
  session.mockReturnValue({ sessionId: SESSION });
  fireEvent.click(screen.getByRole("button", { name: "Put Back" }));
  await screen.findByText("Reply box");
  expect(onGone).not.toHaveBeenCalled();
});

it("closes the tab of a chat whose folder went", async () => {
  list.chats = [LISTED];
  const { queryClient } = open();
  await screen.findByText("Reply box");

  session.mockReturnValue({ sessionId: null });
  await lists(queryClient, []);

  await vi.waitFor(() => {
    expect(onGone).toHaveBeenCalled();
  });
});

it("says a deleted chat no longer exists where Put Back finds its folder gone, and keeps the tab", async () => {
  session.mockReturnValue({ sessionId: SESSION });
  list.chats = [LISTED];
  const { queryClient } = open();
  await screen.findByText("Reply box");
  await queryClient.prefetchQuery(rpcClient.workspaces.folder.queryOptions());
  session.mockReturnValue(DELETED);
  await lists(queryClient, []);
  await screen.findByText("This chat is deleted.");

  session.mockReturnValue({ sessionId: null });
  putBack.mockRejectedValue(new Error("not there"));
  fireEvent.click(screen.getByRole("button", { name: "Put Back" }));

  await screen.findByText("This chat no longer exists.", undefined, {
    timeout: 5000,
  });
  expect(onGone).not.toHaveBeenCalled();
});
