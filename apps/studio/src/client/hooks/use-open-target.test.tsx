import { addBookmarkModalAtom } from "@/client/atoms/add-bookmark-modal";
import { bookmarksAtom } from "@/client/bookmarks/store";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { GroupTabContext } from "@/client/components/window/group-tab";
import { OTHER_ROOT } from "@/shared/bookmarks";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderHook, waitFor } from "@testing-library/react";
import { createStore, getDefaultStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { rightClickMenuAtom } from "@/client/components/window/right-click-menu";

import { openClickGestures, useGesturesFor } from "./use-open-target";

const hostPaths = vi.fn(
  ({ filePaths }: { filePaths: string[] }): Record<string, null | string> =>
    Object.fromEntries(
      filePaths.map((filePath) => [
        filePath,
        filePath === "workspace:/Notes/plan.md"
          ? "/Users/sam/Instrument/Notes/plan.md"
          : null,
      ]),
    ),
);

const { toastError, toastSaid } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSaid: vi.fn(),
}));
vi.mock("@/client/lib/toast", () => ({
  toast: Object.assign(toastSaid, { error: toastError }),
}));
const { defaultBrowser } = vi.hoisted(() => ({
  defaultBrowser: vi.fn(() =>
    Promise.resolve<{ name: null | string }>({ name: "Safari" }),
  ),
}));

// Nothing here opens a link.
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    utils: { defaultBrowser: { call: defaultBrowser } },
    workspace: {
      chats: {
        files: {
          hostPaths: {
            call: (input: { filePaths: string[] }) =>
              Promise.resolve(hostPaths(input)),
          },
        },
      },
    },
  },
}));

const chatId = ChatIdSchema.parse("2026-10-19-copy-path");

afterEach(() => {
  hostPaths.mockClear();
  toastError.mockClear();
  toastSaid.mockClear();
});

async function copied(
  target: Parameters<ReturnType<typeof useGesturesFor>>[0],
) {
  const writeText = vi.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  const { result } = renderHook(() => useGesturesFor());
  const copy = result
    .current(target)
    .destinations.find((destination) => destination.id === "copy");
  copy?.run();
  await waitFor(
    () => {
      expect(writeText).toHaveBeenCalled();
    },
    { interval: 1 },
  );
  return writeText.mock.calls[0];
}

describe("Copy Path", () => {
  // A chat keeps a file in the workspace by its place there, which no other
  // program can open; what is pasted is where it is on this computer.
  it("copies where a path a chat kept is on this computer", async () => {
    await expect(
      copied({ chatId, kind: "path", path: "workspace:/Notes/plan.md" }),
    ).resolves.toEqual(["/Users/sam/Instrument/Notes/plan.md"]);
  });

  it("copies the path as named when it names nothing the chat reaches", async () => {
    await expect(
      copied({ chatId, kind: "path", path: "attachments/gone.png" }),
    ).resolves.toEqual(["attachments/gone.png"]);
  });

  it("copies the path as named with no chat to read it against", async () => {
    await expect(copied({ kind: "path", path: "report.md" })).resolves.toEqual([
      "report.md",
    ]);
    expect(hostPaths).not.toHaveBeenCalled();
  });

  // Where a file in the workspace is depends on the workspace alone.
  it("copies where a file in the workspace is with no chat to read it against", async () => {
    await expect(
      copied({ kind: "path", path: "workspace:/Notes/plan.md" }),
    ).resolves.toEqual(["/Users/sam/Instrument/Notes/plan.md"]);
  });

  it("copies nothing for a file in the workspace that names nothing here", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    const { result } = renderHook(() => useGesturesFor());
    result
      .current({ chatId, kind: "path", path: "workspace:/Gone/plan.md" })
      .destinations.find((destination) => destination.id === "copy")
      ?.run();
    await waitFor(
      () => {
        expect(toastError).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("a click on a link", () => {
  const press = (keys: { meta?: boolean; shift?: boolean }) => {
    const open = vi.fn();
    const openInNewTab = vi.fn();
    openClickGestures({ open, openInNewTab }).onClick({
      altKey: false,
      button: 0,
      ctrlKey: keys.meta ?? false,
      metaKey: keys.meta ?? false,
      shiftKey: keys.shift ?? false,
    } as React.MouseEvent);
    return [open, openInNewTab].map((each) => each.mock.calls.length);
  };

  // Only a menu's Open in New Tab Group makes a group, so Shift, a
  // browser's new window, is a new tab too.
  it.each([
    { expected: [1, 0], keys: {}, name: "plain, here" },
    { expected: [0, 1], keys: { meta: true }, name: "Command, a tab" },
    { expected: [0, 1], keys: { shift: true }, name: "Shift, a tab" },
    {
      expected: [0, 1],
      keys: { meta: true, shift: true },
      name: "Command and Shift, a tab",
    },
  ])("opens $name", ({ expected, keys }) => {
    expect(press(keys)).toEqual(expected);
  });
});

describe("a link's menu in a window with tabs", () => {
  const ask = vi.fn();
  const openPage = vi.fn();
  const openPath = vi.fn();
  const openScreen = vi.fn();
  const surfaceOpen = vi.fn();
  const store = createStore();
  const appWindow = {
    ask,
    browser: null,
    chatId,
    openPage,
    openPath,
    openScreen,
  } satisfies WindowContextValue;
  // A link drawn in a chat's tab: the window's, the tab's, and the chat's
  // own places for a page and a file.
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <WindowContext value={appWindow}>
        <GroupTabContext
          value={{
            close: vi.fn(),
            id: "tab-left",
            isShown: true,
            showPage: vi.fn(),
            step: vi.fn(),
            versionsOf: undefined,
          }}
        >
          <PageOpenContext value={surfaceOpen}>
            <FileOpenContext value={openPath}>{children}</FileOpenContext>
          </PageOpenContext>
        </GroupTabContext>
      </WindowContext>
    </Provider>
  );
  const menuOf = (...asked: Parameters<ReturnType<typeof useGesturesFor>>) =>
    renderHook(() => useGesturesFor(), { wrapper }).result.current(...asked);
  const rightClick = {
    clientX: 0,
    clientY: 0,
    currentTarget: { textContent: "" },
    preventDefault: vi.fn(),
  } as unknown as React.MouseEvent;
  /** The right-click menu's rows as it was last raised, a line as `---`. */
  const menuRows = () =>
    store
      .get(rightClickMenuAtom)
      ?.rows.map((row) => ("separator" in row ? "---" : row.label));

  afterEach(() => {
    store.set(rightClickMenuAtom, null);
    defaultBrowser.mockClear();
    openPage.mockClear();
    openPath.mockClear();
    openScreen.mockClear();
    surfaceOpen.mockClear();
  });

  it.each([
    { kind: "page", url: "https://example.com/" },
    { chatId, kind: "path", path: "/Users/sam/report.md" },
    { href: "/chat-list", kind: "screen" },
  ] as const)("lists the places for a $kind in one order", (target) => {
    expect(menuOf(target).destinations.map((row) => row.label)).toEqual([
      "Open",
      "Open in New Tab",
      "Open in New Window",
      "Open in Split",
      "Open in New Tab Group",
      ...(target.kind === "page" ? ["Open in Default Browser"] : []),
      // A file shows where it is from wherever a link to it is: over the
      // window, at its corner, in the file manager (this window has no
      // Files of its own), and in the Mac's share menu.
      ...(target.kind === "path" ? ["Preview", "Info"] : []),
      "Add to Bookmarks",
      ...(target.kind === "path"
        ? ["Copy Path", "Show in Finder", "Share…"]
        : ["Copy Link"]),
      // A website, too, goes to the Mac's share menu.
      ...(target.kind === "page" ? ["Share…"] : []),
    ]);
  });

  it.each([
    { kind: "page", url: "https://example.com/" },
    { href: "/chat-list", kind: "screen" },
  ] as const)(
    "words a link's menu as a browser does, without the Open its click does, for a $kind",
    async (target) => {
      const link = menuOf(target, { isLink: true });
      link.onContextMenu({
        ...rightClick,
        currentTarget: { textContent: "the docs" },
      } as unknown as React.MouseEvent);
      await waitFor(() => {
        expect(menuRows()).toBeDefined();
      });
      expect(menuRows()).toEqual([
        "Open Link in New Tab",
        "Open Link in New Window",
        "Open Link in Split",
        "Open Link in New Tab Group",
        "---",
        ...(target.kind === "page" ? ["Open Link in Safari", "---"] : []),
        "Add Link to Bookmarks…",
        "Copy Link",
        ...(target.kind === "page" ? ["Share…"] : []),
      ]);
      link.onClick({
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault: vi.fn(),
        shiftKey: false,
      } as unknown as React.MouseEvent);
      expect(
        target.kind === "page" ? surfaceOpen : openScreen,
      ).toHaveBeenCalledTimes(1);
    },
  );

  // A reply links a tab group by its address; the group is gone to where it
  // is, so a menu row for a new tab or split would only do the same.
  it("offers a tab group's link no place to open in but the group itself", async () => {
    const href = "/tab-groups/group:16ba7deb-c828-4884-85a7-0ae62b8065bf";
    const link = menuOf({ href, kind: "screen" }, { isLink: true });
    link.onContextMenu({
      ...rightClick,
      currentTarget: { textContent: "Business" },
    } as unknown as React.MouseEvent);
    await waitFor(() => {
      expect(menuRows()).toBeDefined();
    });
    expect(menuRows()).toEqual(["Add Link to Bookmarks…", "Copy Link"]);
    link.onClick({
      altKey: false,
      ctrlKey: false,
      metaKey: true,
      preventDefault: vi.fn(),
      shiftKey: false,
    } as unknown as React.MouseEvent);
    expect(openScreen).toHaveBeenCalledWith(href);
  });

  it.each([
    ["Open in Split", "split"],
    ["Open in New Tab", "newTab"],
    ["Open in New Tab Group", "newGroup"],
    ["Open in New Window", "window"],
  ])(
    "opens a page from %s in the place it names, asked from the tab",
    (label, gesture) => {
      menuOf({ kind: "page", url: "https://example.com/" })
        .destinations.find((row) => row.label === label)
        ?.run();
      expect(openPage).toHaveBeenCalledWith("https://example.com/", {
        from: { kind: "tab", tab: "tab-left" },
        gesture,
      });
    },
  );

  it("opens with a middle click as a new tab behind, asked from the tab", () => {
    menuOf({ kind: "page", url: "https://example.com/" }).onAuxClick({
      altKey: false,
      button: 1,
      ctrlKey: false,
      metaKey: false,
      preventDefault: vi.fn(),
      shiftKey: false,
    } as unknown as React.MouseEvent);
    expect(openPage).toHaveBeenCalledWith("https://example.com/", {
      from: { kind: "tab", tab: "tab-left" },
      gesture: "background",
    });
  });

  it("opens with Shift and a click as a new tab in front, never a group", () => {
    menuOf({ kind: "page", url: "https://example.com/" }).onClick({
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault: vi.fn(),
      shiftKey: true,
    } as unknown as React.MouseEvent);
    expect(openPage).toHaveBeenCalledWith("https://example.com/", {
      from: { kind: "tab", tab: "tab-left" },
      gesture: "newTab",
    });
  });

  it("keeps a page, a built-in page and a file as bookmarks, once each", async () => {
    const keep = (target: Parameters<typeof menuOf>[0]) =>
      menuOf(target)
        .destinations.find((row) => row.id === "bookmark")
        ?.run();
    keep({ kind: "page", url: "https://example.com/" });
    keep({ href: "/chat-list", kind: "screen" });
    keep({ chatId, kind: "path", path: "workspace:/Notes/plan.md" });
    keep({ kind: "page", url: "https://example.com" });
    await waitFor(
      () => {
        expect(toastSaid).toHaveBeenCalledTimes(4);
      },
      { interval: 1 },
    );
    // Loose in All Bookmarks, the one added last first: the file's, since
    // it is kept once its place on this computer is found.
    expect(
      store
        .get(bookmarksAtom)
        .map(({ folder, root, title, url }) => ({ folder, root, title, url })),
    ).toEqual([
      {
        folder: undefined,
        root: OTHER_ROOT,
        title: "plan.md",
        url: "file:///Users/sam/Instrument/Notes/plan.md",
      },
      {
        folder: undefined,
        root: OTHER_ROOT,
        title: "Chats",
        url: "instrument://screen/chats",
      },
      {
        folder: undefined,
        root: OTHER_ROOT,
        title: "",
        url: "https://example.com/",
      },
    ]);
    expect(toastSaid.mock.calls.map(([said]) => said).toSorted()).toEqual([
      "Added to All Bookmarks",
      "Added to All Bookmarks",
      "Added to All Bookmarks",
      "Already in Bookmarks",
    ]);
  });

  it("sets keeping and copying apart from the places in its menu", async () => {
    menuOf({ kind: "page", url: "https://example.com/" }).onContextMenu(
      rightClick,
    );
    await waitFor(() => {
      expect(menuRows()).toBeDefined();
    });
    expect(menuRows()).toEqual([
      "Open",
      "Open in New Tab",
      "Open in New Window",
      "Open in Split",
      "Open in New Tab Group",
      "---",
      "Open in Safari",
      "---",
      "Add to Bookmarks",
      "Copy Link",
      "Share…",
    ]);
  });

  // Where Instrument is the default browser, the row would open the link
  // back here.
  it("leaves the default browser's row out where it is this app", async () => {
    defaultBrowser.mockResolvedValueOnce({ name: null });
    menuOf(
      { kind: "page", url: "https://example.com/" },
      { isLink: true },
    ).onContextMenu(rightClick);
    await waitFor(() => {
      expect(menuRows()).toBeDefined();
    });
    expect(menuRows()).toEqual([
      "Open Link in New Tab",
      "Open Link in New Window",
      "Open Link in Split",
      "Open Link in New Tab Group",
      "---",
      "Add Link to Bookmarks…",
      "Copy Link",
      "Share…",
    ]);
  });

  // A reply's link passes no name of its own, so its bookmark is named by
  // the words it shows, in the editor Add Link to Bookmarks… opens.
  it("opens the bookmark editor on a link, named by its words", async () => {
    menuOf(
      { kind: "page", url: "https://example.com/docs" },
      { isLink: true },
    ).onContextMenu({
      ...rightClick,
      currentTarget: { textContent: " the docs " },
    } as unknown as React.MouseEvent);
    await waitFor(() => {
      expect(menuRows()).toBeDefined();
    });
    const row = store
      .get(rightClickMenuAtom)
      ?.rows.find(
        (each) => "label" in each && each.label === "Add Link to Bookmarks…",
      );
    if (!row || !("run" in row)) {
      throw new Error("no Add Link to Bookmarks… row");
    }
    row.run();
    await waitFor(() => {
      expect(
        getDefaultStore().get(addBookmarkModalAtom)?.bookmark,
      ).toMatchObject({
        title: "the docs",
        url: "https://example.com/docs",
      });
    });
    expect(getDefaultStore().get(addBookmarkModalAtom)?.isNew).toBe(true);
  });
});

describe("a click with Shift and a key that opens a new tab", () => {
  it.each([
    ["Cmd", "onClick", { button: 0, metaKey: true, shiftKey: false }, "behind"],
    [
      "Cmd Shift",
      "onClick",
      { button: 0, metaKey: true, shiftKey: true },
      "front",
    ],
    [
      "middle",
      "onAuxClick",
      { button: 1, metaKey: false, shiftKey: false },
      "behind",
    ],
    [
      "Shift middle",
      "onAuxClick",
      { button: 1, metaKey: false, shiftKey: true },
      "front",
    ],
  ] as const)("%s opens it where a browser does", (_name, on, event, where) => {
    const opened: string[] = [];
    const clicks = openClickGestures({
      open: () => opened.push("here"),
      openInFront: () => opened.push("front"),
      openInNewTab: () => opened.push("behind"),
    });
    clicks[on]({
      ...event,
      // The other command key, whichever system the test runs on.
      ctrlKey: event.metaKey,
      preventDefault: () => {},
      // Only these are read; the rest of a React event is the DOM's.
    } as unknown as React.MouseEvent);
    expect(opened).toEqual([where]);
  });
});
