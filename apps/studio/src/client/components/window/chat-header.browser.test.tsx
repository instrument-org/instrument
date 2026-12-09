import { holdAndDrag } from "@/tests/hold-and-drag";
import { renderInBrowser } from "@/tests/render-browser";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { bookmarksAtom } from "@/client/bookmarks/store";
import { chatAddressOf } from "@instrument-org/shared";

import { requestBookmarkTab } from "./bookmark-star";
import { ChatHeader } from "./chat-header";
import { type Chat } from "./chats";
import { currentDrag } from "./drag/session";

// Every query stays pending.
vi.mock("@/client/rpc/client", () => {
  const pending = () => new Promise(() => undefined);
  const procedure = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      apply: pending,
      get(_target, key) {
        if (key === "queryOptions" || key === "experimental_liveOptions") {
          return () => ({ queryFn: pending, queryKey: path });
        }
        if (key === "mutationOptions") {
          return (options: object) => ({ mutationFn: pending, ...options });
        }
        return typeof key === "string" ? procedure([...path, key]) : undefined;
      },
    });
  return { rpcClient: procedure([]) };
});

const CHAT: Chat = {
  archived: false,
  firstAsk: "Roofer quotes",
  holds: { apps: [], files: [], sites: [] },
  id: ChatIdSchema.parse("2026-11-14-roofer-quotes"),
  lastUserMessageAt: 0,
  sessionId: StoreId.newSessionId(),
  starred: false,
  status: "idle",
  title: "Roofer quotes",
  titleByApp: true,
  unread: false,
  unreadByUser: false,
  working: false,
};

// The drop zones a test adds to the page. The renders' own cleanup unmounts
// the rest, which it can't once their nodes are taken out from under it.
const zones = new Set<HTMLElement>();
afterEach(() => {
  for (const zone of zones) {
    zone.remove();
  }
  zones.clear();
});

async function renderHeader() {
  const { store } = await renderInBrowser(
    <ChatHeader
      chat={CHAT}
      onDeleted={() => undefined}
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

/** A place outside the head that takes whatever is dropped on it, and says what it carried. */
function dropZone() {
  const zone = document.createElement("div");
  Object.assign(zone.style, {
    height: "200px",
    left: "0",
    position: "fixed",
    top: "200px",
    width: "400px",
  });
  const dropped: { title: string; uri: string }[] = [];
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropped.push({
      title: event.dataTransfer?.getData("text/html") ?? "",
      uri: event.dataTransfer?.getData("text/uri-list") ?? "",
    });
  });
  document.body.append(zone);
  zones.add(zone);
  return { dropped, zone };
}

it("carries the chat's address out of its title by the system's drag, once the press is held", async () => {
  const { title } = await renderHeader();
  const { dropped, zone } = dropZone();

  await holdAndDrag(page.elementLocator(title), page.elementLocator(zone));

  expect(dropped).toEqual([
    {
      title: expect.stringContaining(">Roofer quotes</a>"),
      uri: "instrument://chat/2026-11-14-roofer-quotes",
    },
  ]);
  expect(currentDrag()).toBeUndefined();
  expect(document.querySelector("input")).toBeNull();
});

it("carries nothing out of its title from a press that moves at once", async () => {
  const { title } = await renderHeader();
  const { dropped, zone } = dropZone();

  // The hold is a timer (`LINK_HOLD_MS`); with it stopped, the press moves
  // before it however slow the machine running the test.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await userEvent.dragAndDrop(title, zone);
  } finally {
    vi.useRealTimers();
  }

  expect(dropped).toEqual([]);
});

it("renames the chat on a click of its title, which drags nothing while renaming", async () => {
  const { title } = await renderHeader();

  await userEvent.click(title);

  const field = page.getByRole("textbox");
  await expect.element(field).toHaveValue("Roofer quotes");
  expect(document.querySelector("[draggable=true]")).toBeNull();
});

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
          onDeleted={() => undefined}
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
