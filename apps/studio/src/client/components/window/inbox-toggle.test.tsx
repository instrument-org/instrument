// @vitest-environment jsdom
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { TooltipProvider } from "@/client/components/ui/tooltip";
import { type SidebarAlert } from "@/client/hooks/use-sidebar-alert";
import { rpcClient } from "@/client/rpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, expect, it, vi } from "vitest";

import { SidebarToggle } from "./inbox-toggle";

const waits = vi.hoisted(() => ({ alert: null as null | string }));

vi.mock("@/client/atoms/developer-strip", () => ({
  HAS_DEVELOPER_STRIP: false,
}));
vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => true,
}));
vi.mock("@/client/hooks/use-sidebar-alert", () => ({
  useSidebarAlert: () => waits.alert,
}));
vi.mock("./tab-groups", () => ({ useOpenGroups: () => ({ open: [] }) }));
vi.mock("./window-tabs", async () => {
  const { atom } = await import("jotai");
  return { groupOnScreenAtom: atom(null), useWindowTabs: () => ({}) };
});

afterEach(cleanup);

function draw(alert: null | SidebarAlert, errors: number) {
  waits.alert = alert;
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  client.setQueryData(
    rpcClient.utils.live.exceptions.experimental_liveOptions().queryKey,
    { total: errors, version: 1 },
  );
  const store = createStore();
  store.set(sidebarOpenAtom, false);
  render(
    <QueryClientProvider client={client}>
      <Provider store={store}>
        <TooltipProvider>
          <SidebarToggle />
        </TooltipProvider>
      </Provider>
    </QueryClientProvider>,
  );
  const button = screen.getByRole("button");
  return [
    button.getAttribute("aria-label"),
    button.querySelector("[data-icon-dot]")?.getAttribute("data-icon-dot"),
  ];
}

it.each<[null | SidebarAlert, number, string, string | undefined]>([
  [null, 0, "Show the sidebar", undefined],
  [null, 3, "Show the sidebar · 3 errors", "stopped"],
  // A chat that needs the person isn't hidden by the app's own errors.
  ["asking", 1, "Show the sidebar · A chat needs you · 1 error", "asking"],
])("says %s with %i errors in one dot", (alert, errors, label, dot) => {
  expect(draw(alert, errors)).toEqual([label, dot]);
});
