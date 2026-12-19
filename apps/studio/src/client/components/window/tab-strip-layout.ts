/**
 * Where each tab of a strip stands and how wide it is, worked out in one pass
 * from the room the strip has, as Chromium's `TabStripLayoutHelper` does. The
 * strip moves each tab toward what this returns, so nothing about the row is
 * ever read back from what is drawn mid-motion.
 *
 * Lengths are layout px.
 */

/** The space between two tabs, the strip's `gap-1`. */
export const TAB_GAP = 4;
/** A tab with nothing in it but its icon: a square at the strip's tab height. */
const MIN_TAB = 32;
/** An icon, two or three characters of name, and a close over the name's end. */
const CLOSE_FITS = 60;
/** An icon and a few characters of name clear of its close. */
const NAME_FITS = 80;
/** As wide as a tab gets, however much room there is. */
const MAX_TAB = 240;
/** The tab up in a row that scrolls its icons, named. */
const SCROLLED_UP_TAB = 160;

export type TabDensity = "compact" | "full" | "icon";

/**
 * A tab in the row. One closing or carried off takes no room, so the tabs
 * beside it close up over where it was while it narrows to nothing.
 */
export interface TabSlot {
  key: string;
  state: "carried" | "closing" | "open";
}

interface PlacedTab {
  density: TabDensity;
  key: string;
  left: number;
  width: number;
}

export interface TabStripLayout {
  /** Where the last tab ends. */
  end: number;
  /** Whether even icons do not fit, so the row scrolls them with the tab up named. */
  scrolls: boolean;
  tabs: PlacedTab[];
}

function tabDensity(width: number): TabDensity {
  if (width >= NAME_FITS) {
    return "full";
  }
  return width >= CLOSE_FITS ? "compact" : "icon";
}

/**
 * Lays out `slots` in `room`. `heldRoom`, while a close from under the pointer
 * holds the tabs where they were, is the narrower room they share instead, so
 * the tabs keep their widths and the next close lands under the pointer;
 * giving the row its room back is one more layout.
 */
export function tabStripLayout({
  heldRoom,
  room,
  selectedKey,
  slots,
}: {
  heldRoom?: number | undefined;
  room: number;
  selectedKey: string | undefined;
  slots: readonly TabSlot[];
}): TabStripLayout {
  const open = slots.filter((slot) => slot.state === "open");
  const count = open.length;
  const hasSelected = open.some((slot) => slot.key === selectedKey);
  // A row not laid out yet, or with no room at all, has nothing to share
  // out, so it draws its tabs whole rather than as icons it would scroll.
  const isMeasured = room > 0;
  const scrolls =
    isMeasured && count * MIN_TAB + Math.max(0, count - 1) * TAB_GAP > room;

  const widths = new Map<string, number>();
  if (!isMeasured) {
    for (const slot of open) {
      widths.set(slot.key, MAX_TAB);
    }
  } else if (scrolls) {
    for (const slot of open) {
      widths.set(
        slot.key,
        slot.key === selectedKey
          ? Math.max(MIN_TAB, Math.min(SCROLLED_UP_TAB, room))
          : MIN_TAB,
      );
    }
  } else if (count > 0) {
    const shared = Math.min(room, heldRoom ?? room);
    const content = shared - TAB_GAP * (count - 1);
    const share = content / count;
    // The tab up keeps room for a few characters of its name while the
    // others narrow past that, toward icons.
    const reserved = Math.min(NAME_FITS, content - MIN_TAB * (count - 1));
    const reserves =
      hasSelected && count > 1 && share < NAME_FITS && reserved > share;
    const others = reserves ? (content - reserved) / (count - 1) : share;
    for (const slot of open) {
      const width =
        reserves && slot.key === selectedKey
          ? reserved
          : Math.min(others, MAX_TAB);
      widths.set(slot.key, Math.max(MIN_TAB, width));
    }
  }

  const tabs: PlacedTab[] = [];
  let left = 0;
  let end = 0;
  for (const slot of slots) {
    const width = widths.get(slot.key) ?? 0;
    // A tab taking no room narrows into the right edge of the tab before it,
    // as Chromium's closing tab does, so the gap beside it stays a gap and it
    // never stands past the row's end.
    tabs.push({
      density: tabDensity(width),
      key: slot.key,
      left: width > 0 ? left : end,
      width,
    });
    if (width > 0) {
      end = left + width;
      left = end + TAB_GAP;
    }
  }
  return { end, scrolls, tabs };
}

/**
 * Where a tab's place in the row begins, in layout px from the tab list's left
 * edge and before any scroll or transform: the tab stands in a box of the
 * list's own, whose offset it adds to its own.
 */
export function leftInList(element: HTMLElement, list: HTMLElement) {
  let left = 0;
  let at: Element | null = element;
  while (at instanceof HTMLElement && at !== list && list.contains(at)) {
    left += at.offsetLeft;
    at = at.offsetParent;
  }
  return at === list ? left : left - list.offsetLeft;
}
