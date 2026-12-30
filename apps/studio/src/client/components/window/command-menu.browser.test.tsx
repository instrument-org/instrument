import { afterNextPaint } from "@/client/lib/tab-view-state";
import {
  commandMenuAllTabsAtom,
  commandMenuInPicturesAtom,
  commandMenuMovingTabAtom,
  commandMenuOpenAtom,
  openCommandMenuOnAllTabs,
} from "@/client/atoms/command-menu";
import { renderInBrowser } from "@/tests/render-browser";
import { createStore, getDefaultStore } from "jotai";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { CommandMenu } from "./command-menu";

const opened = vi.hoisted(() => ({ page: vi.fn<(url: string) => void>() }));

/** Asked by whatever lists the menu's rows, each time it renders. */
const shellRead = vi.hoisted(() => vi.fn<() => void>());

// Every query stays pending: the menu's own rows are what is under test.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

vi.mock("@/client/components/window/shell-context", () => ({
  useShell: () => {
    shellRead();
    return {
      goToPlace: () => undefined,
      newGroup: () => undefined,
      newTab: () => undefined,
      projects: [],
    };
  },
}));

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

/** The menu Cmd+K opens, open unless said otherwise. */
async function renderMenu({ isOpen = true, store = createStore() } = {}) {
  store.set(commandMenuOpenAtom, isOpen);
  await renderInBrowser(
    <CommandMenu
      closeGroups={() => undefined}
      openPage={opened.page}
      openScreen={() => undefined}
      showTab={() => undefined}
    />,
    { store },
  );
  return store;
}

// Every window has the menu and renders it on each tab switch, so what lists
// its rows, which reads every tab, group, chat and page, waits for an opening.
it("lists no rows while it is closed, before an opening and after", async () => {
  shellRead.mockClear();
  const store = await renderMenu({ isOpen: false });
  expect(shellRead).not.toHaveBeenCalled();

  store.set(commandMenuOpenAtom, true);
  await expect.element(page.getByText("New Tab Group")).toBeVisible();
  expect(shellRead).toHaveBeenCalled();

  store.set(commandMenuOpenAtom, false);
  await expect.element(page.getByRole("combobox")).not.toBeInTheDocument();
  shellRead.mockClear();
  flushSync(() => {
    store.set(commandMenuAllTabsAtom, true);
  });
  flushSync(() => {
    store.set(commandMenuAllTabsAtom, false);
  });
  expect(shellRead).not.toHaveBeenCalled();
});

describe("the menu opened again", () => {
  it.each([
    ["while it is still closing", 50],
    ["once it has closed", 500],
  ])("is empty %s, and keeps what is typed", async (_case, wait) => {
    const store = await renderMenu();
    await userEvent.fill(page.getByRole("combobox"), "before");
    // As the chord closes it and opens it again.
    store.set(commandMenuOpenAtom, false);
    await new Promise((resolve) => setTimeout(resolve, wait));
    store.set(commandMenuOpenAtom, true);
    const field = page.getByRole("combobox").last();
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveValue("");
    await userEvent.keyboard("after");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await expect.element(field).toHaveValue("after");
    await expect.element(field).toHaveFocus();
    expect(page.getByRole("combobox").elements()).toHaveLength(1);
  });

  it("keeps what is typed after Escape closed it", async () => {
    const store = await renderMenu();
    await userEvent.fill(page.getByRole("combobox"), "before");
    await userEvent.keyboard("{Escape}");
    store.set(commandMenuOpenAtom, true);
    const field = page.getByRole("combobox").last();
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard("after");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await expect.element(field).toHaveValue("after");
  });
});

describe("the menu fading out", () => {
  it("keeps the list of groups to move a tab to", async () => {
    const store = await renderMenu();
    store.set(commandMenuMovingTabAtom, "tab");
    const field = page.getByPlaceholder("Move tab to tab group");
    await expect.element(field).toBeVisible();

    flushSync(() => {
      store.set(commandMenuOpenAtom, false);
    });
    expect(field.elements()).toHaveLength(1);
    await expect.element(field).not.toBeInTheDocument();
  });

  it("keeps its rows when what they are listed from changes", async () => {
    const store = await renderMenu();
    const row = page.getByText("New Tab Group");
    await expect.element(row).toBeVisible();

    flushSync(() => {
      store.set(commandMenuOpenAtom, false);
    });
    flushSync(() => {
      store.set(commandMenuAllTabsAtom, true);
    });
    expect(row.elements()).toHaveLength(1);
  });
});

describe("Return", () => {
  /** Several of the field's events, each drawn before the next, with no time for the rows to catch up. */
  const inOneGo = (...events: ("Enter" | { type: string })[]) => {
    const field = page.getByRole("combobox").element();
    if (!(field instanceof HTMLInputElement)) {
      throw new TypeError("the menu has no field");
    }
    for (const event of events) {
      if (event === "Enter") {
        flushSync(() => {
          field.dispatchEvent(
            new KeyboardEvent("keydown", {
              bubbles: true,
              cancelable: true,
              key: "Enter",
            }),
          );
        });
      } else {
        // Past React's own setter, so it hears the change.
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set?.call(field, event.type);
        flushSync(() => {
          field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        });
      }
    }
  };

  it("pressed twice picks once, though the menu is still fading out", async () => {
    opened.page.mockClear();
    await renderMenu();
    await userEvent.fill(page.getByRole("combobox"), "example.com");
    await expect.element(page.getByText("Go to example.com")).toBeVisible();
    inOneGo("Enter", "Enter");
    await expect.poll(() => opened.page.mock.lastCall).toBeDefined();
    // A second pick would run by here.
    await afterNextPaint();
    expect(opened.page).toHaveBeenCalledTimes(1);
  });

  it("is called off by typing on before the rows catch up", async () => {
    opened.page.mockClear();
    await renderMenu();
    await expect.element(page.getByRole("combobox")).toHaveFocus();
    inOneGo({ type: "example.com" }, "Enter", { type: "example.com/a" });
    await expect.element(page.getByText("Go to example.com/a")).toBeVisible();
    inOneGo({ type: "example.com" });
    await expect
      .element(page.getByText("Go to example.com", { exact: true }))
      .toBeVisible();
    // A Return still waiting would have run by here.
    await afterNextPaint();
    await afterNextPaint();
    expect(opened.page).not.toHaveBeenCalled();
  });
});

describe("going back from All Tabs", () => {
  const field = (name: string) => page.getByRole("combobox", { name });

  it.each([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    [
      "the Back button",
      () => page.getByRole("button", { name: "Back" }).click(),
    ],
  ])("brings the menu's own rows up on %s", async (_by, goBack) => {
    const store = await renderMenu();
    store.set(commandMenuAllTabsAtom, true);
    await expect.element(field("Search tabs")).toHaveFocus();

    await goBack();
    await expect.element(field("Search or type an address")).toHaveFocus();
    expect(store.get(commandMenuOpenAtom)).toBe(true);

    await userEvent.keyboard("{Escape}");
    expect(store.get(commandMenuOpenAtom)).toBe(false);
  });

  it("closes on Escape when the menu was opened on All Tabs", async () => {
    const store = await renderMenu({
      isOpen: false,
      store: getDefaultStore(),
    });
    openCommandMenuOnAllTabs();
    await expect.element(field("Search tabs")).toHaveFocus();
    expect(page.getByRole("button", { name: "Back" }).elements()).toEqual([]);

    await userEvent.keyboard("{Escape}");
    expect(store.get(commandMenuOpenAtom)).toBe(false);
  });

  it("steps out from among the pictures on Escape before it closes", async () => {
    const store = await renderMenu({
      isOpen: false,
      store: getDefaultStore(),
    });
    openCommandMenuOnAllTabs();
    await expect.element(field("Search tabs")).toHaveFocus();
    store.set(commandMenuInPicturesAtom, true);
    expect(page.getByRole("button", { name: "Back" }).elements()).toEqual([]);

    await userEvent.keyboard("{Escape}");
    expect(store.get(commandMenuInPicturesAtom)).toBe(false);
    expect(store.get(commandMenuOpenAtom)).toBe(true);

    await userEvent.keyboard("{Escape}");
    expect(store.get(commandMenuOpenAtom)).toBe(false);
  });
});

// What lists the rows reads every tab, group, chat and page there is.
it("picks another row by a key, the pointer or a held key without listing the rows again", async () => {
  await renderMenu();
  await userEvent.fill(page.getByRole("combobox"), "tab");
  await expect.element(page.getByRole("option").nth(3)).toBeVisible();
  await afterNextPaint();
  shellRead.mockClear();

  const isPicked = async (at: number) => {
    await expect
      .element(page.getByRole("option").nth(at))
      .toHaveAttribute("aria-selected", "true");
  };
  await userEvent.keyboard("{ArrowDown}");
  await isPicked(1);
  await page.getByRole("option").nth(2).hover();
  await page.getByRole("option").nth(3).hover();
  await isPicked(3);
  await userEvent.keyboard("{Meta>}{/Meta}");
  await afterNextPaint();
  expect(shellRead).not.toHaveBeenCalled();
});

// Words pasted in arrive in one change, from the list shown before anything
// was typed straight to the rows for the whole of them. Return runs the row
// picked, so one has to be, and it is the first: what the words name.
describe("the row Return runs after a paste", () => {
  it("is the first", async () => {
    await renderMenu();
    const field = page.getByRole("combobox");
    await expect.element(page.getByText("New Tab Group")).toBeVisible();

    await userEvent.fill(field, "/Users/sam/Documents");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent("sam/Documents");

    // A row picked by a key stays picked while the words stay.
    await userEvent.fill(field, "");
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("option").nth(1))
      .toHaveAttribute("aria-selected", "true");

    await userEvent.fill(field, "example.org");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent("example.org");
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => opened.page.mock.lastCall)
      .toEqual(["https://example.org/", "here"]);
  });
});

// A pick goes in place, as the address field's does; the command key with
// Return opens it in a new tab and Shift-Return in a new window, which the
// picked row says while the key is held. A command does what its menu item
// does whatever is held.
describe("a key held over the row picked", () => {
  it("opens an address in a new tab or a new window, saying so first", async () => {
    await renderMenu();
    const field = page.getByRole("combobox");
    const picked = page.getByRole("option", { selected: true });

    await userEvent.fill(field, "example.org");
    await expect.element(picked).toMatchTextContent("example.org");
    await userEvent.keyboard("{Meta>}");
    await expect.element(picked).toMatchTextContent(/Open in New Tab$/);
    await userEvent.keyboard("{Enter}{/Meta}");
    await expect
      .poll(() => opened.page.mock.lastCall)
      .toEqual(["https://example.org/", "newTab"]);
  });

  it("opens one in a new window on Shift-Return", async () => {
    await renderMenu();
    const picked = page.getByRole("option", { selected: true });
    await userEvent.fill(page.getByRole("combobox"), "example.org");
    await userEvent.keyboard("{Shift>}");
    await expect.element(picked).toMatchTextContent(/Open in New Window$/);
    await userEvent.keyboard("{Enter}{/Shift}");
    await expect
      .poll(() => opened.page.mock.lastCall)
      .toEqual(["https://example.org/", "newWindow"]);
  });

  it("says nothing over a command", async () => {
    await renderMenu();
    await userEvent.fill(page.getByRole("combobox"), "new tab group");
    const picked = page.getByRole("option", { selected: true });
    await expect.element(picked).toMatchTextContent(/^New Tab Group/);
    await userEvent.keyboard("{Meta>}");
    await expect.element(picked).not.toMatchTextContent(/Open in/);
    await userEvent.keyboard("{/Meta}");
  });
});

describe("the row Return runs while typing", () => {
  it("is for every letter typed", async () => {
    await renderMenu();
    const field = page.getByRole("combobox");
    await expect.element(page.getByText("New Tab Group")).toBeVisible();

    // Return straight after the last letter, before the rows can follow: it
    // runs once they have.
    await userEvent.type(field, "example.com{Enter}");
    await expect
      .poll(() => opened.page.mock.lastCall)
      .toEqual(["https://example.com/", "here"]);
  });

  it("stays on the first row when the rows change under a resting pointer", async () => {
    await renderMenu();
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    const first = page.getByRole("option").first();
    const last = page.getByRole("option").last();
    await expect.element(first).toHaveAttribute("aria-selected", "true");
    const moveTo = (x: number, y: number) => {
      const at = {
        bubbles: true,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
      };
      last.element().dispatchEvent(new PointerEvent("pointermove", at));
      last.element().dispatchEvent(new MouseEvent("mousemove", at));
    };

    // The pointer came to rest over the last row before these rows were
    // drawn, and the browser says so again once they are.
    moveTo(40, 40);
    moveTo(40, 40);
    // A pick the moves made would be drawn by now.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(first).toHaveAttribute("aria-selected", "true");

    // A pointer that moves picks the row it is over.
    moveTo(42, 40);
    await expect.element(last).toHaveAttribute("aria-selected", "true");
  });
});

// The menu stays mounted between openings, so nothing of the last one's
// pick may carry over: Return runs the first row of a fresh opening.
describe("the row Return runs in a fresh opening", () => {
  const moveOver = (row: ReturnType<typeof page.getByRole>, x: number) => {
    const at = {
      bubbles: true,
      clientX: x,
      clientY: 40,
      screenX: x,
      screenY: 40,
    };
    row.element().dispatchEvent(new PointerEvent("pointermove", at));
    row.element().dispatchEvent(new MouseEvent("mousemove", at));
  };

  it("is the first, under a pointer that moved while it was closed", async () => {
    const store = await renderMenu();
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    const last = page.getByRole("option").last();
    moveOver(last, 40);
    moveOver(last, 42);
    await expect.element(last).toHaveAttribute("aria-selected", "true");

    store.set(commandMenuOpenAtom, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    store.set(commandMenuOpenAtom, true);
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    // The list comes up under a pointer now somewhere else, and the browser
    // says where it is.
    moveOver(page.getByRole("option").last(), 300);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect
      .element(page.getByRole("option").first())
      .toHaveAttribute("aria-selected", "true");
  });

  it("is the first after a key picked another in the last one", async () => {
    const store = await renderMenu();
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect
      .element(page.getByRole("option").nth(2))
      .toHaveAttribute("aria-selected", "true");

    store.set(commandMenuOpenAtom, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    store.set(commandMenuOpenAtom, true);
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    await expect
      .element(page.getByRole("option").first())
      .toHaveAttribute("aria-selected", "true");
  });
});

describe("the menu's icons", () => {
  it("asks for no icon for an address being typed", async () => {
    await renderMenu();
    const asked: string[] = [];
    const watch = new MutationObserver(() => {
      for (const image of document.querySelectorAll("img")) {
        asked.push(image.src);
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const field = page.getByRole("combobox");
    await userEvent.type(field, "never-visited.org");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent("never-visited.org");
    watch.disconnect();
    expect(asked.filter((src) => src.includes("site-icon"))).toEqual([]);
  });
});

// The field never moves under the caret: the list hangs from it, as tall as
// its rows.
describe("the menu's list", () => {
  it("grows and shrinks below a field that stays where it is", async () => {
    await renderMenu();
    const field = page.getByRole("combobox");
    const list = page.getByRole("listbox");
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    // Once the menu has finished opening.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const top = () => field.element().getBoundingClientRect().top;
    const height = () => list.element().getBoundingClientRect().height;
    const start = { height: height(), top: top() };

    await userEvent.fill(field, "keyboard shortcuts");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent("Keyboard Shortcuts");
    expect(top()).toBe(start.top);
    expect(height()).toBeLessThan(start.height);

    await userEvent.fill(field, "");
    await expect.element(page.getByText("New Tab Group")).toBeVisible();
    expect({ height: height(), top: top() }).toEqual(start);
  });
});
