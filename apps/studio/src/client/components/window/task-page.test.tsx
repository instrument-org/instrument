import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { TaskPage } from "./task-page";

const { ids, putBack } = vi.hoisted(() => ({
  ids: { task: "" },
  putBack: vi.fn<(input: { id: string }) => Promise<null>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    { workspace: { chats: { putBack: { call: putBack } } } },
    {
      query: (route) =>
        route === "workspace.chats.live.tasks"
          ? [
              {
                createdAt: new Date(0),
                id: ids.task,
                status: { kind: "running", line: "Pricing the jars" },
                // Its computer is still at it, or it waits on a card.
                stoppable: true,
                title: "Price the jars",
                updatedAt: new Date(0),
                working: false,
              },
            ]
          : route === "workspace.chats.session"
            ? {
                deleted: { sessionId: "ses_own", title: "Plum jam" },
                sessionId: null,
              }
            : undefined,
    },
  ),
}));
vi.mock("./chat-list-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-list-query")>()),
  chatListOptions: () =>
    queryOptions({
      queryFn: () => Promise.resolve([]),
      queryKey: ["chat-list"],
    }),
}));
vi.mock("./child-tasks", () => ({
  ChildTranscript: ({ foot, lead }: { foot?: ReactNode; lead: ReactNode }) => (
    <div>
      {lead}
      {foot}
    </div>
  ),
}));
vi.mock("./chat-crumb", () => ({ ChatCrumb: () => null, HEAD_DROPS: [] }));
vi.mock("./shell-context", () => ({
  useShell: () => ({ chatTitles: new Map(), projects: [] }),
}));
vi.mock("./context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./context")>()),
  useWindow: () => ({}),
}));

it("offers Put Back under a task of a deleted chat, and no Stop", async () => {
  const task = StoreId.newSessionId();
  ids.task = task;
  putBack.mockResolvedValue(null);
  const chat = ChatIdSchema.parse("2026-12-03-plum-jam");
  renderWithProviders(<TaskPage chat={chat} sessionId={task} />);

  await screen.findByText("This chat is deleted.");
  expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Put Back" }));
  await vi.waitFor(() => {
    expect(putBack).toHaveBeenCalledWith({ id: chat });
  });
});
