import {
  type BookmarkOpBatch,
  type BookmarksSnapshot,
} from "@/shared/bookmarks";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const { toastSaid } = vi.hoisted(() => ({ toastSaid: vi.fn() }));
vi.mock("@/client/lib/toast", () => ({
  toast: Object.assign(toastSaid, { info: toastSaid }),
}));

const KEPT = {
  id: "kept",
  order: 0,
  title: "Trip plans",
  url: "https://trip.example/",
};

/**
 * The window's bookmarks over a bridge whose main has not read them yet:
 * `read` sends the snapshot of what main read, and `sent` is every batch the
 * window sent.
 */
async function unreadWindow() {
  let send: ((snapshot: BookmarksSnapshot) => void) | undefined;
  const sent: BookmarkOpBatch[] = [];
  const api = window.api;
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      ...api,
      bookmarks: {
        apply: (batch: BookmarkOpBatch) => {
          sent.push(batch);
          return Promise.resolve();
        },
        initial: { acks: {}, bookmarks: [], folders: [], loading: true },
        onChange: (listener: (snapshot: BookmarksSnapshot) => void) => {
          send = listener;
          return () => undefined;
        },
      },
    },
  });
  onTestFinished(() => {
    Object.defineProperty(window, "api", { configurable: true, value: api });
    vi.resetModules();
  });
  vi.resetModules();
  const store = await import("./store");
  const actions = await import("./actions");
  const testing = await import("@testing-library/react");
  const { createStore } = await import("jotai");
  return {
    ...store,
    ...actions,
    createStore,
    read: (snapshot: Omit<BookmarksSnapshot, "acks">) => {
      send?.({ acks: {}, ...snapshot });
    },
    sent,
    testing,
  };
}

describe("bookmarks main has not read yet", () => {
  it("take no change until they are read, then keep an address once", async () => {
    const view = await unreadWindow();
    const store = view.createStore();

    expect(store.get(view.bookmarksLoadedAtom)).toBe(false);
    // An op made from what the window shows is refused, and never sent.
    await expect(
      store.set(view.applyBookmarkOpsAtom, [
        { bookmark: { ...KEPT, id: "twin" }, type: "add" },
      ]),
    ).rejects.toThrow("still being read");
    expect(toastSaid).toHaveBeenCalledWith("Bookmarks are still loading");
    expect(view.sent).toEqual([]);
    expect(store.get(view.bookmarksAtom)).toEqual([]);

    // Followed, as a window drawing the bookmarks follows them.
    const stop = store.sub(view.bookmarksLoadedAtom, () => undefined);
    view.read({ bookmarks: [KEPT], folders: [] });
    expect(store.get(view.bookmarksLoadedAtom)).toBe(true);
    stop();

    // Once read, the address is known kept, so keeping it again adds no twin.
    const { Provider } = await import("jotai");
    const { result } = view.testing.renderHook(() => view.useAddBookmark(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });
    result.current({ title: "Again", url: KEPT.url });
    expect(view.sent).toEqual([]);
    result.current({ title: "Other", url: "https://other.example/" });
    result.current({ title: "Newest", url: "https://newest.example/" });
    const ops = view.sent.flatMap((batch) => batch.ops);
    expect(ops).toMatchObject([
      { bookmark: { url: "https://other.example/" }, type: "add" },
      { bookmark: { url: "https://newest.example/" }, type: "add" },
    ]);

    // One kept after it is filed ahead of it, first in All Bookmarks.
    const [other, newest] = ops.map((op) =>
      op.type === "add" ? op.bookmark.order : Number.NaN,
    );
    expect(newest).toBeLessThan(other ?? Number.NaN);
  });

  it("report a bookmark added as the person's once main has it, and none for a batch that is not theirs", async () => {
    const view = await unreadWindow();
    const recordAction = vi.fn<(action: unknown) => void>();
    Object.assign(window.api, { recordAction });
    const store = view.createStore();
    const stop = store.sub(view.bookmarksLoadedAtom, () => undefined);
    view.read({ bookmarks: [], folders: [] });
    stop();

    await store.set(
      view.applyBookmarkOpsAtom,
      [{ bookmark: { ...KEPT, id: "moved-star" }, type: "add" }],
      { logged: false },
    );
    expect(recordAction).not.toHaveBeenCalled();

    await store.set(view.applyBookmarkOpsAtom, [
      { bookmark: KEPT, type: "add" },
    ]);
    await vi.waitFor(() => {
      expect(recordAction.mock.calls).toEqual([
        [
          {
            did: "added",
            kind: "change",
            name: "Trip plans",
            thing: "bookmark",
          },
        ],
      ]);
    });
  });

  it("leave a menu's Add to Bookmarks keeping nothing until they are read", async () => {
    const view = await unreadWindow();
    const { result } = view.testing.renderHook(() => view.useAddBookmark());

    result.current({ title: "Trip", url: KEPT.url });
    expect(toastSaid).toHaveBeenCalledWith(
      "Bookmarks are still loading",
      expect.objectContaining({ line: "Trip" }),
    );
    expect(view.sent).toEqual([]);

    view.testing.act(() => {
      view.read({ bookmarks: [KEPT], folders: [] });
    });
    result.current({ title: "Trip", url: KEPT.url });
    expect(toastSaid).toHaveBeenLastCalledWith(
      "Already in Bookmarks",
      expect.objectContaining({ line: "Trip plans" }),
    );
    expect(view.sent).toEqual([]);
  });

  it("dim the star, which does nothing, until they are read", async () => {
    const view = await unreadWindow();
    const { BookmarkStar } =
      await import("@/client/components/window/bookmark-star");
    const { renderWithDefaultStore } = await import("@/tests/render");
    const { container } = renderWithDefaultStore(
      <BookmarkStar address={KEPT.url} title="Trip" />,
    );
    const star = () => {
      const found = container.querySelector("[data-bookmark-star]");
      if (!(found instanceof HTMLButtonElement)) {
        throw new Error("no star");
      }
      return found;
    };

    expect(star().dataset.bookmarkStar).toBe("loading");
    expect(star().disabled).toBe(true);
    view.testing.fireEvent.click(star());
    expect(view.sent).toEqual([]);

    view.testing.act(() => {
      view.read({ bookmarks: [KEPT], folders: [] });
    });
    await view.testing.waitFor(() => {
      expect(star().dataset.bookmarkStar).toBe("kept");
    });
    expect(star().disabled).toBe(false);
    expect(view.sent).toEqual([]);
    // The star and what it draws are imported afresh, past the reset.
  }, 20_000);
});

it("leaves a deleted chat's bookmarks out of what the window shows, until it is back", async () => {
  const view = await unreadWindow();
  const { deletedChatsAtom } = await import("@/client/atoms/deleted-chats");
  const { ChatIdSchema } = await import("@instrument-org/workspace/client");
  const store = view.createStore();
  const stop = store.sub(view.bookmarksLoadedAtom, () => undefined);
  const chat = "2026-10-16-quiet-dishwashers";
  view.read({
    bookmarks: [
      KEPT,
      { ...KEPT, id: "chat", url: `instrument://chat/${chat}` },
    ],
    folders: [],
  });
  stop();
  const shown = () => store.get(view.bookmarksAtom).map(({ id }) => id);
  expect(shown()).toEqual(["chat", "kept"]);

  store.set(
    deletedChatsAtom,
    new Map([[ChatIdSchema.parse(chat), "undoable" as const]]),
  );
  expect(shown()).toEqual(["kept"]);
  store.set(deletedChatsAtom, new Map());
  expect(shown()).toEqual(["chat", "kept"]);
});
