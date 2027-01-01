import { type KeptFile } from "@/shared/kept-state";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";

type Heard = (file: KeptFile, key: string, value: unknown) => void;

/** What each window has kept, and the windows to tell, as the main process has them. */
const main = { heard: [] as Heard[], kept: {} as Record<string, unknown> };
const was = window.api.keptState;

afterEach(() => {
  window.api.keptState = was;
});

/** The Bookmarks page of a window of its own, over the one main process. */
async function openWindow() {
  vi.resetModules();
  const mine: { hear?: Heard } = {};
  window.api.keptState = {
    askTabs: () => undefined,
    initial: { layout: { ...main.kept } },
    onChange: (listener) => {
      mine.hear = listener;
      main.heard.push(listener);
      return () => undefined;
    },
    onTabsChanged: () => () => undefined,
    otherWindows: () => [],
    set: (file, key, value) => {
      main.kept[key] = value;
      for (const hear of main.heard) {
        if (hear !== mine.hear) {
          hear(file, key, value);
        }
      }
    },
  };
  const { applyBookmarkOpsAtom } = await import("@/client/bookmarks/store");
  const { BookmarksPage } = await import("./bookmarks-page");
  const { WindowContext } = await import("@/client/components/window/context");
  const { renderWithProviders } = await import("@/tests/render");
  // `as`: only what opens a row reads the window, which nothing here does.
  const appWindow = {} as ComponentProps<typeof WindowContext>["value"];
  const { container, store } = renderWithProviders(
    <WindowContext value={appWindow}>
      <BookmarksPage onSearch={() => undefined} q="" />
    </WindowContext>,
  );
  return {
    add: (id: string, title: string) =>
      act(() =>
        store.set(applyBookmarkOpsAtom, [
          {
            bookmark: { id, order: 0, title, url: `https://${id}.example/` },
            type: "add",
          },
        ]),
      ),
    container,
  };
}

it("pastes in one window what was cut in another", async () => {
  Object.assign(navigator, {
    clipboard: { writeText: () => Promise.resolve() },
  });
  const second = await openWindow();
  await second.add("trains", "Trains");
  const first = await openWindow();
  await first.add("recipes", "Recipes");

  const recipes = screen.getByText("Recipes");
  fireEvent.click(recipes);
  fireEvent.keyDown(recipes, { key: "x", metaKey: true });
  expect(screen.queryByText("Recipes")).toBeNull();

  const trains = screen.getByText("Trains");
  fireEvent.click(trains);
  fireEvent.keyDown(trains, { key: "v", metaKey: true });
  await screen.findByText("Recipes");
  expect(second.container.textContent).toContain("Recipes");
});
