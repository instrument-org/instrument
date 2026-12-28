import { holdAndDrag } from "@/tests/hold-and-drag";
import { renderInBrowser } from "@/tests/render-browser";
import { createPortal } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { currentDrag } from "./drag/session";
import { TabLocationRow } from "./tab-location-row";

/** Whether the field's words come with a menu up. */
const menu = vi.hoisted(() => ({ isUp: false }));

// The field's words, which need the app window around them; what is under
// test is the box they sit in. A menu item stands in for the menu a part of
// the place opens: inside the field in React's tree, drawn outside its box.
// A place at rest shows its words, and the input lies under them out of the
// pointer's way, as the field's own does.
vi.mock("./omnibar", () => ({
  Omnibar: ({
    initial,
    onSent,
    resting,
  }: {
    initial: string;
    onSent?: () => void;
    resting?: unknown;
  }) => (
    <>
      {resting !== undefined && (
        <span className="select-text" data-resting="">
          {initial}
        </span>
      )}
      <input
        aria-label="Address"
        defaultValue={initial}
        style={
          resting === undefined
            ? undefined
            : {
                inset: 0,
                opacity: 0,
                pointerEvents: "none",
                position: "absolute",
              }
        }
        onKeyDown={(event) => {
          // Enter sends the tab somewhere, as the field's own does.
          if (event.key === "Enter") {
            onSent?.();
          }
        }}
      />
      {menu.isUp &&
        createPortal(<div role="menuitem">Copy Path</div>, document.body)}
    </>
  ),
}));

afterEach(() => {
  document.body.replaceChildren();
});

/** A place outside the row that takes whatever is dropped on it, and says what it carried. */
function dropZone() {
  const zone = document.createElement("div");
  zone.textContent = "Drop zone";
  Object.assign(zone.style, {
    height: "200px",
    left: "0",
    position: "fixed",
    top: "200px",
    width: "400px",
  });
  const dropped: { types: string[]; uri: string }[] = [];
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropped.push({
      types: [...(event.dataTransfer?.types ?? [])],
      uri: event.dataTransfer?.getData("text/uri-list") ?? "",
    });
  });
  document.body.append(zone);
  return { dropped, zone };
}

async function renderSiteField() {
  const screen = await renderInBrowser(
    <TabLocationRow
      address="https://example.com/a"
      location={{ kind: "page", url: "https://example.com/a" }}
      title="Example"
    />,
  );
  const field = screen.container.querySelector(
    "[data-tab-location] .group\\/field",
  );
  if (!(field instanceof HTMLElement)) {
    throw new Error("no field");
  }
  return field;
}

it("carries nothing out of a web page's field, even from a held press: its site button drags the link", async () => {
  const field = await renderSiteField();
  const { dropped, zone } = dropZone();

  await holdAndDrag(page.elementLocator(field), page.elementLocator(zone));

  expect(dropped).toEqual([]);
  expect(currentDrag()).toBeUndefined();
});

it("carries a folder out of its field as a link only the app opens, never as the folder", async () => {
  const screen = await renderInBrowser(
    <TabLocationRow
      address="file:///Users/mac-user/Reports/"
      location={{ kind: "folder", path: "/Users/mac-user/Reports" }}
      title="Reports"
    />,
  );
  const field = screen.container.querySelector(
    "[data-tab-location] .group\\/field",
  );
  if (!(field instanceof HTMLElement)) {
    throw new Error("no field");
  }
  const { dropped, zone } = dropZone();

  await holdAndDrag(page.elementLocator(field), page.elementLocator(zone));

  expect(dropped).toEqual([
    { types: ["application/x-instrument-link"], uri: "" },
  ]);
});

it("selects no text from a press dragged off the field's words at rest", async () => {
  const field = await renderSiteField();
  const { zone } = dropZone();
  const words = field.querySelector("[data-resting]");
  if (!(words instanceof HTMLElement)) {
    throw new Error("no words");
  }

  await holdAndDrag(page.elementLocator(words), page.elementLocator(zone), {
    holdMs: 0,
  });

  expect(document.getSelection()?.toString()).toBe("");
});

it("leaves a press on a menu opened from the field to the menu", async () => {
  menu.isUp = true;
  const screen = await renderInBrowser(
    <TabLocationRow
      address="https://example.com/a"
      location={{ kind: "page", url: "https://example.com/a" }}
      title="Example"
    />,
  );
  try {
    await userEvent.click(page.getByRole("menuitem", { name: "Copy Path" }));

    expect(document.activeElement).toBe(document.body);
  } finally {
    menu.isUp = false;
    await screen.unmount();
  }
});

const pageRow = (url: string) => (
  <TabLocationRow address={url} location={{ kind: "page", url }} title="Page" />
);
const addressField = () => {
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="Address"]',
  );
  if (!input) {
    throw new Error("no field");
  }
  return input;
};

it("keeps words half typed in the field as the place changes under them, until the caret leaves", async () => {
  const screen = await renderInBrowser(pageRow("https://example.com/a"));
  const typedIn = addressField();
  typedIn.focus();
  await userEvent.keyboard("half");
  await screen.rerender(pageRow("https://example.com/b"));
  expect(addressField()).toBe(typedIn);
  expect(document.activeElement).toBe(typedIn);
  expect(typedIn.value).toContain("half");
  typedIn.blur();
  await expect.poll(() => addressField().value).toBe("https://example.com/b");
});

it("starts the field over when the place changes with nothing typed, or once the field sent the tab there", async () => {
  const screen = await renderInBrowser(pageRow("https://example.com/a"));
  addressField().focus();
  await screen.rerender(pageRow("https://example.com/b"));
  expect(addressField().value).toBe("https://example.com/b");
  const typedIn = addressField();
  typedIn.focus();
  await userEvent.keyboard("half{Enter}");
  await screen.rerender(pageRow("https://example.com/c"));
  expect(addressField()).not.toBe(typedIn);
  expect(addressField().value).toBe("https://example.com/c");
});

it("stars an app page but not the Bookmarks page, which can't keep itself", async () => {
  const stars = async (screen: "bookmarks" | "settings") => {
    const { container, unmount } = await renderInBrowser(
      <TabLocationRow
        address={`/${screen}`}
        location={{ kind: "builtin", screen }}
      />,
    );
    const count = container.querySelectorAll("[data-bookmark-star]").length;
    await unmount();
    return count;
  };
  expect(await stars("settings")).toBe(1);
  expect(await stars("bookmarks")).toBe(0);
});

it("keeps Extensions in a field with its star at the end, as a browser's own page, where Settings is set in words", async () => {
  const starInField = async (screen: "extensions" | "settings") => {
    const { container, unmount } = await renderInBrowser(
      <TabLocationRow
        address={`/${screen}`}
        location={{ kind: "builtin", screen }}
      />,
    );
    const field = container.querySelector("[data-tab-location] .group\\/field");
    const isIn = field?.querySelector("[data-bookmark-star]") != null;
    await unmount();
    return isIn;
  };
  expect(await starInField("extensions")).toBe(true);
  expect(await starInField("settings")).toBe(false);
});
