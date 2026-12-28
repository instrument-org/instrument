import { rpcClient } from "@/client/rpc/client";
import { type TabCarryView, type TabId } from "@/shared/tabs";
import { atom, getDefaultStore } from "jotai";
import { useEffect } from "react";
import { landRemote } from "./drag/session";
import { leftInList } from "./tab-strip-layout";

/**
 * What main has this window's strip show of a tab's drag. A tab held over the
 * strip is only drawn here until it is let go, which is what makes taking it away
 * again cost nothing.
 */
export const tabCarryViewAtom = atom<Exclude<TabCarryView, { kind: "letGo" }>>({
  kind: "row",
});

/** Where the tab held over this window's strip stands along it. */
const tabCarryIndexAtom = atom<number | undefined>(undefined);

export function showTabCarryView(
  view: Exclude<TabCarryView, { kind: "letGo" }>,
) {
  const store = getDefaultStore();
  store.set(tabCarryViewAtom, view);
  if (view.kind !== "incoming") {
    store.set(tabCarryIndexAtom, undefined);
  }
}

async function followTabCarry(signal: AbortSignal) {
  try {
    const views = await rpcClient.window.events.tabCarry.call(undefined, {
      signal,
    });
    for await (const view of views) {
      // Landed as it is heard, before what comes next takes away what is held.
      if (view.kind === "letGo") {
        landRemote();
      } else {
        showTabCarryView(view);
      }
    }
  } catch {
    // The window closing ends the stream.
  }
}

/** Follows what main says the strip shows, for as long as the window is up. */
export function useTabCarryView() {
  useEffect(() => {
    const controller = new AbortController();
    void followTabCarry(controller.signal);
    return () => {
      controller.abort();
    };
  }, []);
}

/**
 * How far past the middle of the tab beside it a held tab goes to take its place,
 * and back to give it up, so a hand at rest on the line does not swap them to and fro.
 */
const TAKES_PLACE_PAST_PX = 8;

/** The tabs a strip draws, with a tab held over it among them. */
export function tabsInView(
  tabs: readonly { id: TabId; pathname: string }[],
  view: TabCarryView,
  index = 0,
): readonly { id: TabId; pathname: string }[] {
  if (view.kind !== "incoming") {
    return tabs;
  }
  const others = tabs.filter((tab) => tab.id !== view.tab.id);
  return [...others.slice(0, index), view.tab, ...others.slice(index)];
}

/**
 * Where a tab with its left edge at a point stands among the tabs other than itself, which are
 * taken where they would stand without it, as the strip lays them out. Layout and
 * not what is drawn, since a tab making way is on its way there, and the answer
 * would move it again. Several held together (files held over the strip, one a
 * tab) stand side by side and are left out as one.
 */
export function stripIndexAt(
  clientX: number,
  tabs: readonly { id: string }[],
  except: readonly string[] | string,
  /** What the strip's row is found under, a selector or the element: the window's strip unless named. */
  root: Element | string = "[data-app-tab-strip]",
) {
  const list =
    typeof root === "string"
      ? document.querySelector<HTMLElement>(`${root} [role=tablist]`)
      : root.querySelector<HTMLElement>("[role=tablist]");
  if (!list) {
    return 0;
  }
  const isHeld = (key: string | undefined) =>
    typeof except === "string"
      ? key === except
      : key !== undefined && except.includes(key);
  const listLeft = list.getBoundingClientRect().left;
  // A tab in a row that scrolls stands where the scroll has moved it, which
  // its offset leaves out.
  const scrolledBy = (element: HTMLElement) => {
    const scroller = element.closest<HTMLElement>("[data-strip-scroller]");
    return scroller && list.contains(scroller) ? scroller.scrollLeft : 0;
  };
  const drawn = [...list.querySelectorAll<HTMLElement>("[data-tab-key]")].map(
    (element) => ({
      key: element.dataset.tabKey,
      left: leftInList(element, list) - scrolledBy(element),
      width: element.offsetWidth,
    }),
  );
  const heldAt = drawn.findIndex(({ key }) => isHeld(key));
  const heldTo = drawn.findLastIndex(({ key }) => isHeld(key));
  const held = drawn[heldAt];
  const last = drawn[heldTo];
  const slot =
    held && last
      ? (drawn[heldTo + 1]?.left ?? last.left + last.width) - held.left
      : 0;
  const before = drawn.filter(({ key, left, width }, index) => {
    const standsAt = held && index > heldTo ? left - slot : left;
    const past =
      held && index < heldAt ? -TAKES_PLACE_PAST_PX : TAKES_PLACE_PAST_PX;
    return !isHeld(key) && clientX > listLeft + standsAt + width / 2 + past;
  });
  const others = tabs.filter((tab) => !isHeld(tab.id));
  const at = others.findIndex((tab) => tab.id === before.at(-1)?.key);
  return at === -1 ? 0 : at + 1;
}
