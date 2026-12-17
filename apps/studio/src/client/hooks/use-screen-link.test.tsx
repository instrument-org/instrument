import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { rightClickMenuAtom } from "@/client/components/window/right-click-menu";
import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { useScreenLink } from "./use-screen-link";

const { pressShortcut } = vi.hoisted(() => ({ pressShortcut: vi.fn() }));
vi.mock("@/client/components/window/drag/press-bookmark", () => ({
  pressShortcut,
}));
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const HREF = "/settings/memory";

function linkIn() {
  const openScreen = vi.fn();
  const open = vi.fn();
  const store = createStore();
  const appWindow = {
    ask: vi.fn(),
    browser: null,
    openPage: vi.fn(),
    openPath: vi.fn(),
    openScreen,
  } satisfies WindowContextValue;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <WindowContext value={appWindow}>{children}</WindowContext>
    </Provider>
  );
  const { result } = renderHook(
    () => useScreenLink(HREF, { open, title: "Settings › Memory" }),
    { wrapper },
  );
  return { link: result.current, open, openScreen, store };
}

const mouse = (fields: Partial<React.MouseEvent>) =>
  ({
    altKey: false,
    button: 0,
    clientX: 10,
    clientY: 20,
    ctrlKey: false,
    currentTarget: { textContent: "" },
    metaKey: false,
    preventDefault: vi.fn(),
    shiftKey: false,
    ...fields,
  }) as unknown as React.MouseEvent;

describe("a page's link drawn as a button", () => {
  it("opens where the surface says on a plain click", () => {
    const { link, open, openScreen } = linkIn();
    link.onClick(mouse({}));
    expect(open).toHaveBeenCalledOnce();
    expect(openScreen).not.toHaveBeenCalled();
  });

  it.each([
    {
      expected: { gesture: "background" },
      name: "a Command-click, in a tab behind",
      press: (link: ReturnType<typeof useScreenLink>) => {
        link.onClick(mouse({ metaKey: true }));
      },
    },
    {
      expected: { gesture: "newTab" },
      name: "a Shift-click, in a tab in front",
      press: (link: ReturnType<typeof useScreenLink>) => {
        link.onClick(mouse({ shiftKey: true }));
      },
    },
    {
      expected: { gesture: "background" },
      name: "a middle click, in a tab behind",
      press: (link: ReturnType<typeof useScreenLink>) => {
        link.onAuxClick(mouse({ button: 1 }));
      },
    },
  ])("opens the page on $name", ({ expected, press }) => {
    const { link, open, openScreen } = linkIn();
    press(link);
    expect(open).not.toHaveBeenCalled();
    expect(openScreen).toHaveBeenCalledWith(HREF, expected);
  });

  it("raises the link's menu on a right click", () => {
    const { link, store } = linkIn();
    link.onContextMenu(mouse({ button: 2 }));
    const rows = store
      .get(rightClickMenuAtom)
      ?.rows.map((row) => ("label" in row ? row.label : "—"));
    expect(rows).toMatchInlineSnapshot(`
      [
        "Open",
        "Open in New Tab",
        "Open in New Window",
        "Open in Split",
        "Open in New Tab Group",
        "—",
        "Add to Bookmarks",
        "Copy Link",
      ]
    `);
  });

  it("is held as a link to the page once a press becomes a drag", () => {
    const { link } = linkIn();
    const press = { button: 0 } as React.PointerEvent<HTMLElement>;
    link.onPointerDown(press);
    expect(pressShortcut).toHaveBeenCalledWith(press, {
      href: HREF,
      title: "Settings › Memory",
    });
  });
});
