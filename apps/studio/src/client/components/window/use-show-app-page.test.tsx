import { renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { WindowContext, type WindowContextValue } from "./context";
import { GroupTabContext } from "./group-tab";
import { useShowAppPage } from "./use-show-app-page";

// A group with no tab at an app's page, so every ask opens one.
vi.mock("./window-tabs", () => ({
  useWindowTabs: () => ({ allTabs: [], groupOnScreen: "group-a" }),
}));

it("opens an app's page after the group's tab it is asked from, which need not have the keyboard", () => {
  const appWindow = {
    ask: vi.fn(),
    browser: null,
    openPage: vi.fn(),
    openPath: vi.fn(),
    openScreen: vi.fn(),
  } satisfies WindowContextValue;
  const { result } = renderHook(() => useShowAppPage(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WindowContext value={appWindow}>
        <GroupTabContext
          value={{
            close: () => {},
            id: "tab-right",
            isShown: true,
            showPage: () => {},
            step: () => {},
            versionsOf: undefined,
          }}
        >
          {children}
        </GroupTabContext>
      </WindowContext>
    ),
  });
  result.current("notion");
  expect(appWindow.openScreen).toHaveBeenCalledWith("/apps/notion", {
    from: { kind: "tab", tab: "tab-right" },
    gesture: "newTab",
  });
});
