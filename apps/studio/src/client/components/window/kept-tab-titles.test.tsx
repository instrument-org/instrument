import { clearKeptState } from "@/client/lib/kept-state";
import { type WindowTab } from "@/shared/window/window-tab";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { keptTabTitles, useKeepTabTitles } from "./kept-tab-titles";
import { useChatChrome } from "./use-chat-chrome";

// A chat list still being read: the window has drawn and it has not landed.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

afterEach(clearKeptState);

const chat = ChatIdSchema.parse("garden");
const other = ChatIdSchema.parse("other");
const task = StoreId.newSessionId();

const tabAt = (id: string, href: string): WindowTab => ({
  href,
  id,
  kind: "screen",
});

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

it("names a tab's chat by the title it last had until the chat list is read", () => {
  renderHook(() => {
    useKeepTabTitles(
      [tabAt("1", `/chats/${chat}`), tabAt("2", `/tasks/${task}?chat=${chat}`)],
      {
        chatTitles: new Map([
          [chat, "Garden plan"],
          [other, "On no tab"],
        ]),
        taskTitles: new Map([[task, "Price the seeds"]]),
      },
    );
  });

  const { result } = renderHook(useChatChrome, { wrapper });

  expect(result.current.listed).toBeUndefined();
  expect([...result.current.chatTitles]).toEqual([[chat, "Garden plan"]]);
  expect([...keptTabTitles().tasks]).toEqual([[task, "Price the seeds"]]);
});
