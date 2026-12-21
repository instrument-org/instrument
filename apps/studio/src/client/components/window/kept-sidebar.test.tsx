import { clearKeptState } from "@/client/lib/kept-state";
import { firstAnswers } from "@/client/lib/first-answers";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { type WindowTab } from "@/shared/window/window-tab";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { useAppsBySlug } from "./apps-by-slug";
import { keepSidebar } from "./kept-sidebar";
import { useRowLines } from "./row-half";
import { useChatChrome } from "./use-chat-chrome";

// Every read is still on its way: the window has drawn and nothing landed.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

afterEach(() => {
  clearKeptState();
  sharedQueryClient.clear();
});

const chat = ChatIdSchema.parse("garden");
const task = StoreId.newSessionId();

const tabAt = (href: string): WindowTab => ({ href, id: href, kind: "screen" });

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={sharedQueryClient}>
    {children}
  </QueryClientProvider>
);

it("draws rows as the window last had them until their reads land", async () => {
  keepSidebar({
    apps: [{ name: "Linear", site: "https://linear.app", slug: "linear" }],
    chats: [
      {
        id: chat,
        second: { line: "Plant in April.", strong: true, tone: "news" },
        title: "Garden plan",
      },
    ],
    projects: [{ created: new Date(0), id: "prj_1", name: "Allotment" }],
    tasks: [{ id: task, title: "Price the seeds" }],
  });
  void firstAnswers();

  const linesOf = (href: string) =>
    renderHook(() => useRowLines(tabAt(href), useChatChrome().chatTitles), {
      wrapper,
    }).result.current;

  expect(linesOf(`/chats/${chat}`)).toMatchObject({
    line: "Plant in April.",
    strong: true,
    title: "Garden plan",
    tone: "news",
  });
  expect(linesOf(`/tasks/${task}?chat=${chat}`)).toMatchObject({
    line: "Garden plan",
    title: "Price the seeds",
  });
  expect(linesOf("/apps/linear")).toMatchObject({
    line: "linear.app",
    title: "Linear",
  });
  expect(linesOf("/chats?project=prj_1")).toMatchObject({ title: "Allotment" });

  // The list is not taken as read, nor the kept projects as fresh.
  expect(
    renderHook(useChatChrome, { wrapper }).result.current.listed,
  ).toBeUndefined();
  expect(
    sharedQueryClient.getQueryState(
      rpcClient.workspace.projects.list.queryKey(),
    )?.fetchStatus,
  ).toBe("fetching");
  expect(renderHook(useAppsBySlug, { wrapper }).result.current.size).toBe(1);
});
