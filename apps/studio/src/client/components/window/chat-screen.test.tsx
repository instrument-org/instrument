import { deletedChatsAtom } from "@/client/atoms/deleted-chats";
import { toastList } from "@/client/lib/toast-list";
import { renderWithDefaultStore } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { sleep } from "radashi";
import { beforeEach, expect, it, vi } from "vitest";

import { ChatScreen } from "./chat-screen";
import { type GroupTab, GroupTabContext } from "./group-tab";
import { noteRestoredTabs } from "./restored-tabs";

const { list } = vi.hoisted(() => ({
  list: {
    chats: [] as { id: string; sessionId: string; title: string }[],
    /** Whether no run of the workspace answers any more. */
    isStopped: false,
  },
}));

vi.mock("@/client/rpc/client", async () => {
  const { fakeRpcClient } = await import("@/tests/rpc-client");
  const { WorkspaceStoppedError } = await import("@/client/rpc/host-link");
  return {
    rpcClient: fakeRpcClient(
      {},
      {
        query: (route) => {
          if (route === "workspace.chats.session") {
            if (list.isStopped) {
              throw new WorkspaceStoppedError(new Promise(() => undefined));
            }
            return { sessionId: null };
          }
          // No model picked, and nothing said of the chat but that it is there.
          if (route.startsWith("workspace.chats.live.")) {
            return {};
          }
          return route === "workspaces.folder"
            ? { path: "/Users/mac-user/Instrument" }
            : undefined;
        },
      },
    ),
  };
});
vi.mock("./chat-list-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-list-query")>()),
  chatListOptions: () =>
    queryOptions({
      queryFn: () => Promise.resolve(list.chats),
      queryKey: ["chat-list"],
    }),
}));
vi.mock("@/client/components/task/chat", () => ({
  ChatConversation: () => <p>Reply box</p>,
}));
vi.mock("./context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./context")>()),
  useWindow: () => ({}),
}));
// How long a chat being made is waited for is that hook's own to test.
vi.mock("./use-stays-missing", () => ({
  useStaysMissing: ({ isMissing }: { isMissing: boolean }) => isMissing,
}));

const CHAT = ChatIdSchema.parse("2026-12-03-plum-jam");
const LISTED = {
  id: CHAT,
  sessionId: StoreId.newSessionId(),
  title: "Plum jam",
};
const onGone = vi.fn();
const toasts = () =>
  toastList
    .getToasts()
    .filter((each) => !each.leaving)
    .map(({ title }) => title);

function open(id: string) {
  // `as`: a tab as much as the screen reads of one here.
  const tab = { hasKeyboard: true, id, isShown: true } as GroupTab;
  return renderWithDefaultStore(
    <GroupTabContext value={tab}>
      <ChatScreen
        chatId={CHAT}
        isUp
        onGone={onGone}
        sendContext={() => Promise.resolve(undefined)}
      />
    </GroupTabContext>,
  );
}

async function lists(client: QueryClient, chats: (typeof LISTED)[]) {
  await act(async () => {
    client.setQueryData(["chat-list"], chats);
    // The library tells its readers a timer later.
    await sleep(0);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  list.chats = [];
  list.isStopped = false;
  getDefaultStore().set(deletedChatsAtom, new Map());
  for (const { id } of toastList.getToasts()) {
    toastList.remove(id);
  }
});

it("closes the tab of a chat whose folder went, as an older build on another computer deletes one, and says so", async () => {
  list.chats = [LISTED];
  const { queryClient } = open("tab-open");
  await screen.findByText("Reply box");

  await lists(queryClient, []);
  await vi.waitFor(() => {
    expect(onGone).toHaveBeenCalledOnce();
  });
  expect(toasts()).toEqual(["The chat was deleted"]);
  expect(getDefaultStore().get(deletedChatsAtom).get(CHAT)).toBe("gone");
});

it("does not say it again where another tab of the window has", async () => {
  list.chats = [LISTED];
  const { queryClient } = open("tab-open");
  await screen.findByText("Reply box");
  getDefaultStore().set(deletedChatsAtom, new Map([[CHAT, "gone"]]));

  await lists(queryClient, []);
  await vi.waitFor(() => {
    expect(onGone).toHaveBeenCalledOnce();
  });
  expect(toasts()).toEqual([]);
});

it("closes a tab that came back on a chat gone since, saying nothing, and tells the person who opens one", async () => {
  noteRestoredTabs([{ id: "tab-restored" }]);
  const restored = open("tab-restored");
  await vi.waitFor(() => {
    expect(onGone).toHaveBeenCalledOnce();
  });
  restored.unmount();

  onGone.mockClear();
  open("tab-opened");
  await screen.findByText(/no longer/u);
  expect(onGone).not.toHaveBeenCalled();
  expect(toasts()).toEqual([]);
});

it("says the app needs to restart in a chat the list does not have, once no run of the workspace follows", async () => {
  list.isStopped = true;
  open("tab-open");
  await screen.findByText("Instrument needs to restart");
  expect(onGone).not.toHaveBeenCalled();
});
