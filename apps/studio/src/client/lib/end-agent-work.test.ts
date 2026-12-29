import { rpcClient } from "@/client/rpc/client";
import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

import { endAgentWork } from "./end-agent-work";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

it("leaves nothing the workspace last said at work", () => {
  const { browser, chats } = rpcClient.workspace;
  const client = new QueryClient();
  const activity = browser.live.agentActivity.key({ input: {} });
  const inUse = browser.live.inUse.experimental_liveKey();
  // As the chat's own page and its tasks' tabs read them, whatever the chat.
  const input = { id: "2026-12-28-water-the-beds-a1b2" } as never;
  const asks = chats.live.asks.experimental_liveKey({ input });
  const tasks = chats.live.tasks.experimental_liveKey({ input });
  client.setQueryData(activity, { "tab:1": { chat: "a", lastAt: 1 } });
  client.setQueryData(inUse, [{ chatId: "a", targetId: "tab:1" }] as never);
  client.setQueryData(asks, [{ id: "ask", kind: "page" }] as never);
  const done = {
    id: "2",
    status: { kind: "done", line: "Dug" },
    stoppable: false,
    working: false,
  };
  client.setQueryData(tasks, [
    {
      id: "1",
      status: { kind: "running", line: "Digging" },
      stoppable: true,
      working: true,
    },
    done,
  ] as never);

  endAgentWork(client);

  expect(client.getQueryData(activity)).toEqual({});
  expect(client.getQueryData(inUse)).toEqual([]);
  expect(client.getQueryData(asks)).toEqual([]);
  expect(client.getQueryData(tasks)).toEqual([
    {
      id: "1",
      status: { kind: "failed", line: "Digging" },
      stoppable: false,
      stoppedBy: "app",
      working: false,
    },
    done,
  ]);
});
