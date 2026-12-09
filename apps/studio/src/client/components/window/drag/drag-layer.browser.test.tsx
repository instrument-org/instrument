import { renderInBrowser } from "@/tests/render-browser";
import { getDefaultStore } from "jotai";
import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";

import { useContentDrag } from "./content-drag";
import { DragLayer } from "./drag-layer";
import { followNative, followNativeNowhere } from "./session";

afterEach(() => {
  document.body.replaceChildren();
});

const LINK = {
  id: "l",
  kind: "link",
  title: "Example",
  url: "https://example.com/",
} as const;

function Link() {
  const dragProps = useContentDrag({
    kind: "link",
    title: LINK.title,
    url: LINK.url,
  });
  return <span {...dragProps}>Pressed</span>;
}

it("draws this window's own link at the pointer as a chip, near its press and away from it", async () => {
  await renderInBrowser(
    <>
      <Link />
      <DragLayer chatTitles={new Map()} entries={[]} projects={[]} />
    </>,
    // The drag is published to the window's own store.
    { store: getDefaultStore() },
  );
  // The link goes up in the system's drag, as a press that moves does.
  page
    .getByText("Pressed")
    .element()
    .dispatchEvent(
      new DragEvent("dragstart", {
        bubbles: true,
        clientX: 10,
        clientY: 10,
        dataTransfer: new DataTransfer(),
      }),
    );
  const chip = page.getByText(LINK.title);

  followNativeNowhere(LINK, { x: 12, y: 12 });
  await expect.element(chip).toBeVisible();

  followNative(LINK, { x: 300, y: 300 }, false);
  await expect.element(chip).toBeVisible();

  page
    .getByText("Pressed")
    .element()
    .dispatchEvent(new DragEvent("dragend", { bubbles: true }));
});
