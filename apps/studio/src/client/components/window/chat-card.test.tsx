import { ActiveTabProvider } from "@/client/hooks/use-active-tab";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatCard } from "./chat-card";

const { answer, opened, pane } = vi.hoisted(() => ({
  answer: { links: [] as object[], made: [] as object[], sent: [] as object[] },
  opened: vi.fn(),
  pane: { width: 0 },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.chats.live.files"
          ? structuredClone(answer)
          : undefined,
    },
  ),
}));
vi.mock("./chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () => [
      {
        holds: { apps: [], files: [], sites: ["example.com"] },
        id: "2026-11-14-roofer-quotes",
      },
    ],
    queryKey: ["chat-list"],
  }),
}));
vi.mock("@/client/hooks/use-open-target", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGesturesFor: () => (target: { path: string }) => ({
    onClick: () => {
      opened(target.path);
    },
  }),
}));

const chatId = ChatIdSchema.parse("2026-11-14-roofer-quotes");
const NARROW = 600;
const ROOMY = 1200;

function file(name: string, more: object = {}) {
  return {
    at: Date.UTC(2026, 10, 14, 12),
    hostPath: `/tmp/${name}`,
    isHere: true,
    messageId: "msg",
    path: `/work/${name}`,
    ...more,
  };
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(1));

async function show(isActive = true) {
  const onBesideChange = vi.fn();
  const card = (isTabActive: boolean) => (
    <ActiveTabProvider isActive={isTabActive}>
      <ChatCard chatId={chatId} onBesideChange={onBesideChange} />
      <p>The conversation</p>
    </ActiveTabProvider>
  );
  const { queryClient, rerender } = renderWithProviders(card(isActive));
  await settle();
  return {
    /** The chat's files are read again. */
    answered: async () => {
      void queryClient.refetchQueries();
      await settle();
    },
    comeUp: () => {
      rerender(card(true));
    },
    onBesideChange,
  };
}

const head = () => screen.getByRole("button", { name: /^\d+ files?/ });
const said = () => document.querySelector("[aria-live]")?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly report: (entries: object[]) => void) {}
      disconnect() {
        // Reports once, as it starts.
      }
      observe() {
        this.report([{ contentRect: { width: pane.width } }]);
      }
      unobserve() {
        // See `disconnect`.
      }
    },
  );
  pane.width = ROOMY;
  Object.assign(answer, {
    links: [],
    made: [file("quotes.pdf"), file("notes.md")],
    sent: [],
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  opened.mockClear();
});

it("leaves a chat with one file to its reply", async () => {
  answer.made = [file("quotes.pdf")];
  await show();

  expect(screen.queryByRole("region")).toBeNull();
});

it("stays open beside a conversation with room as a file in it opens", async () => {
  const { onBesideChange } = await show();
  fireEvent.click(head());
  expect(onBesideChange).toHaveBeenLastCalledWith(true);

  fireEvent.click(screen.getByRole("button", { name: "quotes.pdf" }));

  expect(opened).toHaveBeenCalledExactlyOnceWith("/work/quotes.pdf");
  expect(screen.getByRole("button", { name: "quotes.pdf" })).toBeTruthy();
});

it.each([
  [
    "a file in it opens",
    () => fireEvent.click(screen.getByRole("button", { name: "quotes.pdf" })),
  ],
  ["Escape is pressed", () => fireEvent.keyDown(head(), { key: "Escape" })],
  [
    "the conversation is pressed",
    () => fireEvent.pointerDown(screen.getByText("The conversation")),
  ],
])("folds over a narrow conversation as %s", async (_, leave) => {
  pane.width = NARROW;
  const { onBesideChange } = await show();
  fireEvent.click(head());
  expect(screen.getByRole("button", { name: "quotes.pdf" })).toBeTruthy();
  expect(onBesideChange).not.toHaveBeenCalledWith(true);

  leave();

  expect(screen.queryByRole("button", { name: "quotes.pdf" })).toBeNull();
});

it("says for four seconds what a reply added, and nothing for what was there", async () => {
  const { answered } = await show();
  expect(said()).toBe("");

  answer.made = [file("map.pdf"), ...answer.made];
  await answered();
  expect(said()).toBe("Added map.pdf");

  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(said()).toBe("");
});

it("keeps what a reply added for when its tab comes up", async () => {
  const { answered, comeUp } = await show(false);
  answer.made = [file("map.pdf"), ...answer.made];
  await answered();
  act(() => {
    vi.advanceTimersByTime(60_000);
  });

  comeUp();
  expect(said()).toBe("Added map.pdf");

  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(said()).toBe("");
});

it("lists a file on another computer without opening it", async () => {
  answer.made = [
    file("quotes.pdf", {
      computer: "Kitchen Mac",
      hostPath: null,
      isHere: false,
    }),
    file("notes.md"),
  ];
  await show();
  fireEvent.click(head());

  const row = screen.getByTitle("quotes.pdf, on Kitchen Mac");
  fireEvent.click(row);

  expect(opened).not.toHaveBeenCalled();
});

it("lists the first few links of many, and the rest on a press", async () => {
  answer.links = Array.from({ length: 9 }, (_, at) => ({
    at: 1,
    messageId: "msg",
    name: `page ${at}`,
    url: `https://example.com/${at}`,
  }));
  await show();
  fireEvent.click(screen.getByRole("button", { name: "2 files, 9 links" }));
  const listed = () => screen.getAllByRole("button", { name: /^Page/ }).length;
  expect(listed()).toBe(5);

  fireEvent.click(screen.getByRole("button", { name: "Show 4 more" }));

  expect(listed()).toBe(9);
});
