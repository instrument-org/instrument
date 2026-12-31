// @vitest-environment jsdom
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { TooltipProvider } from "@/client/components/ui/tooltip";
import { type AppAlert } from "@/client/hooks/use-sidebar-alert";
import { rpcClient } from "@/client/rpc/client";
import { chatNeedOf } from "@/shared/chat-need";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { type WaitingChat } from "./group-leads";
import { SidebarToggle } from "./inbox-toggle";

const waits = vi.hoisted(() => ({
  alerts: [] as string[],
  arriveAt: vi.fn(),
  chats: [] as unknown[],
  showGroup: vi.fn(),
}));

vi.mock("@/client/atoms/developer-strip", () => ({
  HAS_DEVELOPER_STRIP: false,
}));
vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => true,
}));
vi.mock("@/client/hooks/use-sidebar-alert", () => ({
  useAppAlerts: () => waits.alerts,
}));
vi.mock("./use-waiting-chats", () => ({ useWaitingChats: () => waits.chats }));
vi.mock("./shell-context", () => ({
  useShell: () => ({ showGroup: waits.showGroup }),
}));
vi.mock("./window-tabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./window-tabs")>()),
  useWindowTabs: () => ({ arriveAt: waits.arriveAt }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  waits.arriveAt.mockClear();
  waits.showGroup.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function waiting(title: string, state: Partial<Chat>): WaitingChat {
  const chat: Chat = {
    archived: false,
    firstAsk: title,
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-09-16-${title.toLowerCase()}`),
    lastUserMessageAt: 0,
    messageCount: 0,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title,
    titleByApp: true,
    unread: true,
    unreadByUser: false,
    working: false,
    ...state,
  };
  return {
    chat,
    group: `group of ${title}`,
    need: chatNeedOf([chat]) ?? "unread",
    tabId: `tab of ${title}`,
  };
}

function draw({
  alerts = [],
  chats = [],
  errors = 0,
}: {
  alerts?: AppAlert[];
  chats?: WaitingChat[];
  errors?: number;
}) {
  waits.alerts = alerts;
  waits.chats = chats;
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
  return { button: screen.getByRole("button"), store };
}

function hover(button: HTMLElement) {
  fireEvent.pointerEnter(button, { pointerType: "mouse" });
  act(() => {
    vi.advanceTimersByTime(400);
  });
}

const cardRows = () =>
  [...document.querySelectorAll("[data-slot=hover-card-content] button")].map(
    (row) => row.textContent,
  );

const REPLY = waiting("Seeds", {});
const QUESTION = waiting("Garden", { status: "waiting" });

it.each<[string, Parameters<typeof draw>[0], string, string | undefined]>([
  ["nothing", {}, "Show the sidebar", undefined],
  ["a chat", { chats: [REPLY] }, "Show the sidebar · New reply", "unread"],
  ["errors", { errors: 3 }, "Show the sidebar · 3 errors", "warning"],
  [
    "the app's trouble over a chat",
    { alerts: ["offline"], chats: [REPLY] },
    "Show the sidebar · Offline · New reply",
    "warning",
  ],
  // A chat that needs the person isn't hidden by the app's own errors.
  [
    "a chat over errors",
    { chats: [QUESTION, REPLY], errors: 1 },
    "Show the sidebar · A chat needs you · 1 error",
    "asking",
  ],
])("has one mark for %s", (_, pending, label, mark) => {
  const { button } = draw(pending);
  expect([
    button.getAttribute("aria-label"),
    button.querySelector("[data-icon-dot]")?.getAttribute("data-icon-dot"),
  ]).toEqual([label, mark]);
});

it("lists what waits on hover, and goes to the chat picked", () => {
  const { button, store } = draw({
    alerts: ["offline"],
    chats: [QUESTION, REPLY],
    errors: 2,
  });
  hover(button);
  expect(cardRows().slice(1)).toEqual([
    "Offline",
    "GardenNeeds you",
    "Seeds",
    "2 errors",
  ]);
  fireEvent.click(screen.getByText("Seeds"));
  expect(waits.arriveAt).toHaveBeenCalledWith("tab of Seeds");
  expect(waits.showGroup).toHaveBeenCalledWith("group of Seeds");
  expect(cardRows()).toEqual([]);
  expect(store.get(sidebarOpenAtom)).toBe(false);
});

it("counts the chats past the first five", () => {
  const { button } = draw({
    chats: ["A", "B", "C", "D", "E", "F", "G"].map((each) => waiting(each, {})),
  });
  hover(button);
  expect(cardRows().slice(1)).toEqual([
    "A",
    "B",
    "C",
    "D",
    "E",
    "2 more in the sidebar",
  ]);
});

it("opens no card with nothing waiting", () => {
  hover(draw({}).button);
  expect(cardRows()).toEqual([]);
});

it("opens no card over the first-time card about the hidden sidebar", () => {
  const { button } = draw({ chats: [REPLY] });
  const hint = document.createElement("div");
  hint.dataset.sidebarHiddenHint = "";
  document.body.append(hint);
  hover(button);
  expect(cardRows()).toEqual([]);
  hint.remove();
});
