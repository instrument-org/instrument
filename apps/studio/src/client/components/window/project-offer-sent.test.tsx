import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { act, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { type Chat, type Project } from "./chats";
import { GroupTabContext } from "./group-tab";
import { ProjectOffer } from "./project-offer";

const app = vi.hoisted(() => ({
  chat: undefined as unknown,
  dismissed: [] as unknown[],
}));

const PROJECT: Project = {
  created: new Date(0),
  id: "garden",
  name: "Garden",
};

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        if (route === "workspace.dismissals.set") {
          app.dismissed.push(input);
          return {};
        }
        return undefined;
      },
      query: (route) =>
        route === "workspace.projects.list"
          ? [PROJECT]
          : route === "workspace.dismissals.live.list"
            ? {}
            : undefined,
    },
  ),
}));
vi.mock("./chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () => [app.chat],
    queryKey: ["chat-list"],
  }),
}));
vi.mock("./window-tabs", () => ({
  useWindowTabs: () => ({ groupOwn: { group: { project: "garden" } } }),
}));

const CHAT: Chat = {
  archived: false,
  firstAsk: "",
  holds: { apps: [], files: [], sites: [] },
  id: ChatIdSchema.parse("2026-06-15-chat"),
  lastUserMessageAt: 1000,
  messageCount: 0,
  sessionId: StoreId.newSessionId(),
  starred: false,
  status: "working",
  title: "Plan the beds",
  titleByApp: true,
  unread: false,
  unreadByUser: false,
  working: true,
};

beforeEach(() => {
  app.dismissed = [];
});

it("stays up as a new chat's first message lands, and takes a later one as a no", async () => {
  app.chat = CHAT;
  const { queryClient } = renderWithProviders(
    <GroupTabContext
      value={{
        close: () => undefined,
        group: "group",
        id: "tab",
        isShown: true,
        showPage: () => undefined,
        step: () => undefined,
        versionsOf: undefined,
      }}
    >
      <ProjectOffer chatId={CHAT.id} />
    </GroupTabContext>,
  );
  await screen.findByRole("group", { name: "Add to Garden" });
  // The query cache tells its readers on a timer of 0, waited out here so
  // each row is drawn before the next.
  const row = (change: Partial<Chat>) =>
    act(async () => {
      queryClient.setQueryData(["chat-list"], [{ ...CHAT, ...change }]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  await row({ lastUserMessageAt: 1200, messageCount: 1 });
  expect(app.dismissed).toEqual([]);

  await row({ lastUserMessageAt: 5000, messageCount: 3 });
  expect(app.dismissed).toMatchObject([
    { dismissals: { "project-offer/2026-06-15-chat": { about: "garden" } } },
  ]);
});
