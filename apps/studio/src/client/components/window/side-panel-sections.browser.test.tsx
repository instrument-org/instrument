import { renderInBrowser } from "@/tests/render-browser";
import { getDefaultStore } from "jotai";
import { RESET } from "jotai/utils";
import { useContext } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { dragAtom } from "./drag/session";
import { keptPanelOrderAtom, PANEL_SECTIONS } from "./side-panel-order";
import { PanelSections, PressSectionContext } from "./side-panel-sections";

function Head({ height, onOpen }: { height: number; onOpen: () => void }) {
  const press = useContext(PressSectionContext);
  return (
    <button
      onClick={onOpen}
      onPointerDown={press}
      style={{ height }}
      type="button"
    />
  );
}

const pointer = (target: EventTarget, type: string, y: number) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: 20,
      clientY: y,
      isPrimary: true,
    }),
  );

const section = (name: string) =>
  document.querySelector<HTMLElement>(`[data-panel-section="${name}"]`);
const middleOf = (name: string) => {
  const box = section(name)?.getBoundingClientRect();
  return box ? box.top + box.height / 2 : 0;
};
/** The sections as they stand down the page, one with no height left out. */
const standing = () =>
  [...document.querySelectorAll<HTMLElement>("[data-panel-section]")]
    .filter((each) => each.offsetHeight > 0)
    .map((each) => each.dataset["panelSection"]);

const onOpen = vi.fn();

/** The panel with 60px sections, Scheduled having nothing to show. */
async function panel() {
  getDefaultStore().set(keptPanelOrderAtom, RESET);
  onOpen.mockClear();
  const head = <Head height={60} onOpen={onOpen} />;
  await renderInBrowser(
    <div style={{ width: 256 }}>
      <PanelSections
        contents={{
          apps: head,
          bookmarks: head,
          chats: head,
          files: head,
          outsideLinks: <div />,
          scheduled: <div />,
          web: head,
        }}
        group="up"
      />
    </div>,
    // The drag is published to the window's own store.
    { store: getDefaultStore() },
  );
}

/** Presses a section's heading and carries it to `y`. */
function carry(name: string, y: number) {
  const button = section(name)?.querySelector("button");
  if (!button) {
    throw new Error(`No ${name}`);
  }
  const from = middleOf(name);
  pointer(button, "pointerdown", from);
  pointer(window, "pointermove", from + 10);
  pointer(window, "pointermove", y);
}

afterEach(() => {
  pointer(window, "pointercancel", 0);
});

it("moves a section to where it is let go, past one with nothing to show, and keeps the order", async () => {
  await panel();
  expect(standing()).toEqual(["apps", "chats", "files", "web", "bookmarks"]);
  carry("files", middleOf("apps"));
  await expect
    .poll(() => getDefaultStore().get(dragAtom)?.landing)
    .toEqual({ before: "apps", kind: "section" });
  pointer(window, "pointerup", middleOf("apps"));
  await expect
    .poll(standing)
    .toEqual(["files", "apps", "chats", "web", "bookmarks"]);
  expect(getDefaultStore().get(keptPanelOrderAtom)).toHaveLength(
    PANEL_SECTIONS.length,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(onOpen).not.toHaveBeenCalled();
});

it("opens the place while a section is held and puts it back on Escape", async () => {
  await panel();
  const at = section("web")?.firstElementChild?.getBoundingClientRect().top;
  carry("files", middleOf("bookmarks") + 20);
  // Everything under it closes up into the place it left.
  await expect
    .poll(() => section("web")?.firstElementChild?.getBoundingClientRect().top)
    .toBe((at ?? 0) - 68);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  await expect
    .poll(() => section("web")?.firstElementChild?.getBoundingClientRect().top)
    .toBe(at);
  expect(standing()).toEqual(["apps", "chats", "files", "web", "bookmarks"]);
});

it("still opens a section's list on a click of its heading", async () => {
  await panel();
  section("chats")?.querySelector("button")?.click();
  expect(onOpen).toHaveBeenCalledOnce();
});
