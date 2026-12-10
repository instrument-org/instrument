import { type FinderShown, type ScreenView } from "@/client/atoms/window";
import { useTabId } from "@/client/hooks/use-active-tab";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import { useLayoutEffect, useMemo, useState } from "react";

import { type PageChromeSlots } from "./browser-tabs";
import { useGroupTab } from "./group-tab";
import { type TabLocation } from "./tab-location";

/**
 * Where a tab wants the window's page drawn: the element the page lies
 * over, the row its reload and controls go into, and whether the page is
 * what the tab shows right now. A tab with no page to show reports nothing.
 */
interface PageSlot {
  chrome: PageChromeSlots | undefined;
  host: HTMLElement;
  isShown: boolean;
}

/**
 * What one tab's screen says about itself, by the tab it is drawn in: one of
 * the window's own tabs, or a group's tab beside a chat or in a draft's
 * band. Each fact is written by the screen that knows it, through
 * `useTabSurface`, and goes when that screen changes it or leaves.
 */
export interface TabSurface {
  /**
   * What the tab's Finder has in it, by host path, so a draft opened over
   * the tab, or with it up behind, names them as the chat will be told them,
   * whichever tab is up by the time it is sent. The window's own Files tabs
   * alone: a draft's band has a Finder of its own.
   */
  finder?: FinderShown;
  /** Where the window's page is drawn while this tab is up; one of the window's own tabs alone. */
  slot?: PageSlot;
  /**
   * What the screen shows, in the terms the conversation is told it. What
   * goes with a message is read from the tab in view at the moment of
   * sending, so it is what the person was looking at and never a screen they
   * left. The page's words and the screen's address are added at send time
   * by the layout, which holds both.
   */
  view?: ScreenView;
  /**
   * Where the folder on the screen was walked to, which is how the location
   * bar names it. Apart from the view because it is for the person alone: an
   * iCloud Drive app folder is walked to under iCloud Drive, while the
   * conversation is told where it really is.
   */
  walked?: { hostPath: string; walked: string };
}

/**
 * Where a tab's row says it stands, given what its address says and what its
 * screen says about itself: the folder as it was walked to, and the one item
 * selected in it.
 */
export function surfaceLocation(
  fromHref: TabLocation,
  { finder, view, walked }: TabSurface = {},
): TabLocation {
  if (fromHref.kind === "folder" && view?.folder) {
    const [only, ...more] = finder?.selected ?? [];
    return {
      ...fromHref,
      ...(walked
        ? { hostPath: walked.hostPath, path: walked.walked }
        : { path: view.folder.display }),
      ...(only && more.length === 0 ? { selected: only.path } : {}),
    };
  }
  return fromHref;
}

/** Every tab's surface, by the tab's id; a tab with nothing to say is not named. In memory only, with the elements. */
export const tabSurfaceAtom = atom<Readonly<Record<string, TabSurface>>>({});

/**
 * The element the window's page is drawn in for the window's whole life,
 * moved from one tab's host to the next's, so a page and its edit session
 * never remount as tabs are switched. The window puts it where the tab up's
 * slot says, or in its hidden holder when no slot is said; the one other
 * move is a side with the keyboard carrying it from its last page element
 * to the next as its tab up changes (`SideCard`). So it never stands in a
 * side without the keyboard, where the side's own page is drawn.
 */
export const pageStageAtom = atom(() => {
  const element = document.createElement("div");
  element.className = "relative h-full min-h-0";
  return element;
});

type Surfaces = Readonly<Record<string, TabSurface>>;
/** Each fact as said, for a screen saying it. */
type Facts = Required<TabSurface>;

/** One tab's surface, read for that tab alone: another tab's changing draws nothing here. */
export function useTabSurfaceOf(tabId: string): TabSurface | undefined {
  return useAtomValue(
    useMemo(
      () => selectAtom(tabSurfaceAtom, (surfaces) => surfaces[tabId]),
      [tabId],
    ),
  );
}

/** The surfaces with one tab's fact set, or the same surfaces when it already is that value. */
export function putSurface<K extends keyof TabSurface>(
  surfaces: Surfaces,
  key: string,
  field: K,
  value: Facts[K],
): Surfaces {
  const was = surfaces[key];
  if (was?.[field] === value) {
    return surfaces;
  }
  return { ...surfaces, [key]: { ...was, [field]: value } };
}

/**
 * The surfaces with one tab's fact gone, when it is still the value given:
 * a screen arriving in the same tab as one leaves has said its own by then,
 * and is not cleared with it. A tab left with nothing is dropped.
 */
export function dropSurface<K extends keyof TabSurface>(
  surfaces: Surfaces,
  key: string,
  field: K,
  value: Facts[K],
): Surfaces {
  const was = surfaces[key];
  if (was?.[field] !== value) {
    return surfaces;
  }
  const { [field]: _gone, ...rest } = was;
  if (Object.keys(rest).length === 0) {
    const { [key]: _tab, ...others } = surfaces;
    return others;
  }
  return { ...surfaces, [key]: rest };
}

/**
 * How two values of each fact are told apart, since screens build a fresh
 * object for one on each render. A slot is its elements, compared by
 * identity; every other fact is plain data, compared by value.
 */
type SameFact = {
  [K in keyof Facts]: (a: Facts[K] | null, b: Facts[K] | null) => boolean;
};
const sameFact: SameFact = {
  finder: sameData,
  slot: (a, b) =>
    a !== null &&
    b !== null &&
    a.host === b.host &&
    a.isShown === b.isShown &&
    a.chrome === b.chrome,
  view: sameData,
  walked: sameData,
};

function sameData(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether two values of a fact say the same thing, null being nothing said. */
export function sameSurface<K extends keyof TabSurface>(
  field: K,
  a: Facts[K] | null,
  b: Facts[K] | null,
): boolean {
  const same: SameFact[K] = sameFact[field];
  return a === b || same(a, b);
}

/**
 * Says one fact about the tab this screen is drawn in, for as long as the
 * screen is mounted and says it. Null says nothing and clears nothing: a
 * layout route with a child screen inside it passes null so the child's
 * answer stands.
 */
export function useTabSurface<K extends keyof TabSurface>(
  field: K,
  value: Facts[K] | null,
) {
  const setSurfaces = useSetAtom(tabSurfaceAtom);
  const groupTabId = useGroupTab()?.id;
  const appTabId = useTabId();
  const key = groupTabId ?? appTabId;
  // The value as first said, kept while each render says the same again,
  // so the effect below runs only when what is said changes.
  const [said, setSaid] = useState(value);
  if (said !== value && !sameSurface(field, said, value)) {
    setSaid(value);
  }
  // Before paint, so the window draws what a screen says (a page's slot
  // above all) in the same frame as the screen that says it.
  useLayoutEffect(() => {
    if (said === null) {
      return;
    }
    setSurfaces((current) => putSurface(current, key, field, said));
    return () => {
      setSurfaces((current) => dropSurface(current, key, field, said));
    };
  }, [field, key, said, setSurfaces]);
}
