import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ChatScreen } from "./chat-screen";

vi.mock("@/client/rpc/client", async () => {
  const { fakeRpcClient } = await import("@/tests/rpc-client");
  const { WorkspaceStoppedError } = await import("@/client/rpc/host-link");
  return {
    rpcClient: fakeRpcClient(
      {},
      {
        query: (route) => {
          if (route === "workspace.chats.session") {
            throw new WorkspaceStoppedError(new Promise(() => undefined));
          }
          return undefined;
        },
      },
    ),
  };
});

it("says the app needs to restart in a chat the list does not have, once no run of the workspace follows", async () => {
  renderWithProviders(
    <ChatScreen
      chatId={ChatIdSchema.parse("garden-plan")}
      isUp
      onGone={vi.fn()}
      sendContext={() => Promise.resolve(undefined)}
    />,
  );
  expect(await screen.findByText("Instrument needs to restart")).toBeTruthy();
});
