import { type Draft } from "@/shared/drafts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { WindowContext, type WindowContextValue } from "./context";
import { type GroupTab, GroupTabContext } from "./group-tab";
import { ShellContext, type WindowShell } from "./shell-context";
import { useConnectFromDirectory } from "./use-connect-from-directory";
import { seedWindowTabsAtom } from "./window-tabs";

const created = vi.hoisted(() => [] as Draft[]);

vi.mock("@/client/drafts/store", async (original) => {
  const { atom } = await import("jotai");
  return {
    ...(await original<typeof import("@/client/drafts/store")>()),
    createDraftAtom: atom(null, (_get, _set, draft: Draft) => {
      created.push(draft);
    }),
  };
});

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

vi.mock("@/client/lib/kept-state", async (original) => ({
  ...(await original<typeof import("@/client/lib/kept-state")>()),
  keptInOtherWindows: () => [],
}));

const PAGE_TAB = "tab_page";

it("asks the agent in a draft filed under no project, whatever project the page's group is in", () => {
  const store = createStore();
  store.set(seedWindowTabsAtom, {
    activeByGroup: { g: PAGE_TAB },
    groups: { g: { project: "travel" } },
    tabs: [{ group: "g", href: "/apps", id: PAGE_TAB, kind: "screen" }],
  });
  const startChat = vi.fn();
  // The window and its shell, as far as a Connect press reads them.
  const shell = {
    defaultModelURI: "model",
    projects: [{ created: new Date(1), id: "travel", name: "Travel" }],
    startChat,
  } as unknown as WindowShell;
  const appWindow = { ask: vi.fn() } as unknown as WindowContextValue;
  const groupTab = {
    close: vi.fn(),
    group: "g",
    id: PAGE_TAB,
    isShown: true,
    showPage: vi.fn(),
    step: vi.fn(),
    versionsOf: undefined,
  } satisfies GroupTab;
  const { result } = renderHook(useConnectFromDirectory, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>
        <Provider store={store}>
          <WindowContext.Provider value={appWindow}>
            <GroupTabContext.Provider value={groupTab}>
              <ShellContext value={shell}>{children}</ShellContext>
            </GroupTabContext.Provider>
          </WindowContext.Provider>
        </Provider>
      </QueryClientProvider>
    ),
  });
  act(() => {
    result.current.askAgent("Connect Gmail");
  });
  expect(created).toHaveLength(1);
  expect(created[0]?.words).toBe("Connect Gmail");
  expect(created[0]?.projectId).toBeUndefined();
  expect(startChat).toHaveBeenCalledWith(
    created[0]?.id,
    expect.objectContaining({ prompt: "Connect Gmail" }),
    PAGE_TAB,
    { fromPage: true },
  );
});
