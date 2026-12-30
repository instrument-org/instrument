import { renderInBrowser } from "@/tests/render-browser";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { bookmarksAtom } from "@/client/bookmarks/store";
import { chatAddressOf } from "@instrument-org/shared";

import { requestBookmarkTab } from "./bookmark-star";
import { ChatHeader } from "./chat-header";
import { type Chat } from "./chats";

const startWindowDrag = vi.hoisted(() => vi.fn(() => Promise.resolve()));

// Every query stays pending.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { startWindowDrag: { call: startWindowDrag } },
  }),
}));

const CHAT: Chat = {
  archived: false,
  firstAsk: "Roofer quotes",
  holds: { apps: [], files: [], sites: [] },
  id: ChatIdSchema.parse("2026-11-14-roofer-quotes"),
  lastUserMessageAt: 0,
  messageCount: 0,
  sessionId: StoreId.newSessionId(),
  starred: false,
  status: "idle",
  title: "Roofer quotes",
  titleByApp: true,
  unread: false,
  unreadByUser: false,
  working: false,
};

async function renderHeader() {
  const { store } = await renderInBrowser(
    <ChatHeader
      chat={CHAT}
      onNewProject={() => undefined}
      onOpenProject={() => undefined}
      onShowChats={() => undefined}
      onSetProject={() => undefined}
      projects={[]}
    />,
  );
  const title = page.getByRole("button", { name: "Roofer quotes" });
  await expect.element(title).toBeVisible();
  return { store, title: title.element() };
}

it("moves the window by a drag of the title, which renames nothing", async () => {
  const { title } = await renderHeader();
  const { x, y } = title.getBoundingClientRect();
  const press = (type: string, dx: number, buttons: number) => {
    title.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: type === "pointermove" ? -1 : 0,
        buttons,
        clientX: x + 5 + dx,
        clientY: y + 5,
      }),
    );
  };

  press("pointerdown", 0, 1);
  press("pointermove", 10, 1);
  press("pointerup", 10, 0);
  title.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

  expect(startWindowDrag).toHaveBeenCalledOnce();
  await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
});

it("renames the chat on a click of its title", async () => {
  const { title } = await renderHeader();

  await userEvent.click(title);

  const field = page.getByRole("textbox");
  await expect.element(field).toHaveValue("Roofer quotes");
});

it.each(["Roofer quotes", "Chat menu"])(
  "opens the chat's menu on a right-click of %s",
  async (name) => {
    await renderHeader();

    await userEvent.click(page.getByRole("button", { name }), {
      button: "right",
    });

    await expect
      .element(page.getByRole("menuitem", { name: "Rename" }))
      .toBeVisible();
    expect(document.querySelector("input")).toBeNull();
  },
);

it("bookmarks the chat on ⌘D, and opens its bookmark's editor on a second ⌘D", async () => {
  const { store } = await renderHeader();
  const kept = () =>
    store
      .get(bookmarksAtom)
      .filter((bookmark) => bookmark.url === chatAddressOf(CHAT.id))
      .map((bookmark) => bookmark.title);

  requestBookmarkTab();
  await expect.poll(kept).toEqual(["Roofer quotes"]);
  requestBookmarkTab();
  await expect
    .element(page.getByRole("dialog", { name: "Edit bookmark" }))
    .toBeVisible();
  expect(kept()).toEqual(["Roofer quotes"]);
});

it.each([
  // A short name and title share a narrow head.
  { project: "Work", shown: true, title: "Roofer quotes", width: 360 },
  // A long name gives way to the title.
  {
    project: "Quarterly planning and budget notes",
    shown: false,
    title: "Roofer quotes",
    width: 320,
  },
  // A long title truncates first: it counts only up to its cap.
  {
    project: "Work",
    shown: true,
    title:
      "Comparing the three roofer quotes against last year’s repair invoices",
    width: 560,
  },
])(
  "shows the project’s name “$project” beside “$title” at $width px: $shown",
  async ({ project, shown, title, width }) => {
    await renderInBrowser(
      <div style={{ display: "flex", width }}>
        <ChatHeader
          chat={{ ...CHAT, project: "work", title }}
          onNewProject={() => undefined}
          onOpenProject={() => undefined}
          onShowChats={() => undefined}
          onSetProject={() => undefined}
          projects={[{ created: new Date(0), id: "work", name: project }]}
        />
      </div>,
    );
    const crumb = page.getByRole("button", { name: `Open “${project}”` });
    await expect.element(crumb).toBeInTheDocument();
    const name = crumb.element().querySelector("[data-project-name]");
    expect(name?.checkVisibility({ visibilityProperty: true })).toBe(shown);
  },
);
