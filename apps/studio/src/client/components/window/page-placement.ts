import { atom } from "jotai";

import { type PageChromeSlots } from "./browser-tabs";

/**
 * Where a window's pages are drawn, decided in one place.
 *
 * The window has one page stage (`BrowserTabs`: the page panel of the tab
 * up, its edit session, its asks tray), an element kept for the window's
 * life, and each side of a tab group drawn in it has an element of its own
 * for the page panel it draws itself. Both are moved into the page element
 * of the side whose page they draw, or into the window's hidden holder,
 * where a guest left over them is parked. `placePages` says which side has
 * which, from what each side says of itself; `PagePlacer` moves them as
 * sides say it, inside the commit that changes it, so the stage stands in a
 * side's next page element in the commit that mounts it, ahead of the
 * stage's panel measuring its slot.
 */

/** What one side of a tab group, as one window tab draws it, says of itself. */
export interface SideFacts {
  /** Whether it has the keyboard in its group. */
  hasKeyboard: boolean;
  /** Whether its window tab is the one in front and its group the one on screen there. */
  isActive: boolean;
  /** Whether its group is the one on screen in its window tab. */
  isUp: boolean;
  /** The page tab it has up, while that tab's page element is mounted. */
  page: string | undefined;
}

export interface Placement {
  /** The sides that draw their own page panel, each with the page tab it draws. */
  ownPages: ReadonlyMap<string, string>;
  /** The side the stage stands in; none puts it in the holder. */
  stage: string | undefined;
}

/**
 * Which side the stage stands in and which sides draw their own page: the
 * stage in the one side in front with the keyboard and a page drawn, and
 * every side without the keyboard, of a group on screen, with a page drawn,
 * its own. So the stage is only ever in the keyboard side's page element or
 * the holder, and never where a side draws its own page.
 */
export function placePages(sides: ReadonlyMap<string, SideFacts>): Placement {
  let stage: string | undefined;
  for (const [key, side] of sides) {
    if (side.isActive && side.hasKeyboard && side.page !== undefined) {
      stage = key;
      break;
    }
  }
  const ownPages = new Map<string, string>();
  for (const [key, side] of sides) {
    if (!side.hasKeyboard && side.isUp && side.page !== undefined) {
      ownPages.set(key, side.page);
    }
  }
  return { ownPages, stage };
}

/** A side's key: the window tab drawing it, its group and where it stands. */
export function sideKey(windowTab: string, group: string, side: 0 | 1) {
  return `${windowTab}\n${group}\n${side}`;
}

/** A page panel a side draws itself, as `BrowserTabs` portals it. */
interface OwnPage {
  /** The row slots of the side's tab its reload and controls go into. */
  chrome: PageChromeSlots | undefined;
  /** The element the panel is portaled into, the side's own for its life. */
  element: HTMLElement;
  group: string;
  isActive: boolean;
  key: string;
  /** Where the side stands, so the page is placed again as it moves without resizing. */
  place: string;
  tabId: string;
}

/** What the window draws from the placement: the stage's row slots and whether it is in a side, and each page a side draws itself. */
interface PlacementView {
  ownPages: readonly OwnPage[];
  stage: { chrome: PageChromeSlots | undefined; isShown: boolean };
}

/** All a side registers: its facts, and what its own page panel needs. */
interface SideEntry extends SideFacts {
  chrome: PageChromeSlots | undefined;
  group: string;
  place: string;
}

/**
 * The window's one owner of where its pages are drawn. Sides register their
 * page element (from its ref, as it mounts, and its cleanup) and their facts
 * (from a layout effect); every registration works out `placePages` again
 * and moves the stage and each side's own element where it says, only where
 * a parent differs, so it is the same however often it runs. What the window
 * draws from it (`view`) is read through `subscribe`, told only when it
 * changes: its readers draw inside the commit that told them, so a side
 * drawn again by that, with nothing about it changed, tells them nothing
 * and the commits end there.
 */
class PagePlacer {
  /** The element the window's page is drawn in for the window's life. */
  readonly stage: HTMLDivElement;
  private readonly entries = new Map<
    string,
    { facts: SideEntry | undefined; host: HTMLElement | null }
  >();
  private readonly ownElements = new Map<string, HTMLDivElement>();
  private holder: HTMLElement | null = null;
  private placement: Placement = { ownPages: new Map(), stage: undefined };
  private shown: PlacementView = {
    ownPages: [],
    stage: { chrome: undefined, isShown: false },
  };
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.stage = document.createElement("div");
    this.stage.className = "relative h-full min-h-0";
    this.stage.dataset.pageStage = "";
  }

  /** The window's hidden holder, where what no side draws waits. */
  setHolder = (element: HTMLElement | null) => {
    this.holder = element;
    this.apply();
  };

  /** A side's page element, from its ref as the element mounts. */
  setHost(key: string, element: HTMLElement) {
    const entry = this.entries.get(key);
    if (entry?.host === element) {
      return;
    }
    this.entries.set(key, { facts: entry?.facts, host: element });
    this.apply();
  }

  /**
   * A side's page element gone, from its ref's cleanup: nothing changes
   * while the side has another element up, whichever of the two React
   * reached first.
   */
  dropHost(key: string, element: HTMLElement) {
    const entry = this.entries.get(key);
    if (entry?.host !== element) {
      return;
    }
    this.entries.set(key, { facts: entry.facts, host: null });
    this.apply();
  }

  /** What a side says of itself, each time it changes. */
  setSide(key: string, facts: SideEntry) {
    const entry = this.entries.get(key);
    this.entries.set(key, { facts, host: entry?.host ?? null });
    this.apply();
  }

  /** A side gone from the window. */
  dropSide(key: string) {
    this.entries.delete(key);
    this.ownElements.get(key)?.remove();
    this.ownElements.delete(key);
    this.apply();
  }

  /** Whether a side's page is the stage's, as last placed. */
  holdsStage(key: string) {
    return this.placement.stage === key;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  view = () => this.shown;

  private apply() {
    const facts = new Map<string, SideFacts>();
    for (const [key, { facts: said, host }] of this.entries) {
      if (said) {
        facts.set(key, { ...said, page: host ? said.page : undefined });
      }
    }
    const placement = placePages(facts);
    this.placement = placement;

    const stageHost =
      placement.stage === undefined
        ? this.holder
        : (this.entries.get(placement.stage)?.host ?? null);
    if (stageHost) {
      if (this.stage.parentElement !== stageHost) {
        stageHost.append(this.stage);
      }
    } else if (this.stage.parentElement) {
      // No holder yet: out of every side until there is one.
      this.stage.remove();
    }

    const ownPages: OwnPage[] = [];
    for (const [key, { facts: said, host }] of this.entries) {
      const tabId = placement.ownPages.get(key);
      if (tabId === undefined || !said || !host) {
        const element = this.ownElements.get(key);
        if (element && element.parentElement !== this.holder) {
          if (this.holder) {
            this.holder.append(element);
          } else {
            element.remove();
          }
        }
        continue;
      }
      const element = this.ownElementOf(key);
      if (element.parentElement !== host) {
        host.append(element);
      }
      ownPages.push({
        chrome: said.chrome,
        element,
        group: said.group,
        isActive: said.isActive,
        key,
        place: said.place,
        tabId,
      });
    }
    const stageFacts =
      placement.stage === undefined
        ? undefined
        : this.entries.get(placement.stage)?.facts;
    this.show({
      ownPages,
      stage: {
        chrome: stageFacts?.chrome,
        isShown: placement.stage !== undefined,
      },
    });
  }

  private ownElementOf(key: string) {
    let element = this.ownElements.get(key);
    if (!element) {
      element = document.createElement("div");
      // Over the whole page element, a layer of its own, so the stage
      // standing there for a moment beside it never pushes it.
      element.className = "absolute inset-0";
      element.dataset.ownPage = "";
      this.ownElements.set(key, element);
    }
    return element;
  }

  /**
   * Keeps what the window draws and tells its readers at once: a side says
   * it inside a commit, so the readers' render is flushed with that commit,
   * before anything else runs or paints.
   */
  private show(next: PlacementView) {
    if (sameView(this.shown, next)) {
      return;
    }
    this.shown = next;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

function sameView(a: PlacementView, b: PlacementView) {
  return (
    a.stage.chrome === b.stage.chrome &&
    a.stage.isShown === b.stage.isShown &&
    a.ownPages.length === b.ownPages.length &&
    a.ownPages.every((page, at) => {
      const other = b.ownPages[at];
      return (
        other !== undefined &&
        page.key === other.key &&
        page.tabId === other.tabId &&
        page.chrome === other.chrome &&
        page.element === other.element &&
        page.isActive === other.isActive &&
        page.place === other.place &&
        page.group === other.group
      );
    })
  );
}

/** The window's page placement, made as the window first draws. */
export const pagePlacementAtom = atom(() => new PagePlacer());
