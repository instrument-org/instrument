import { atom, getDefaultStore } from "jotai";

const openAtom = atom(false);

/**
 * The page the open command menu was called up from, when its chord was
 * pressed in one: the menu says the chord again passes it on to the page.
 */
const pageAtom = atom<null | CommandMenuPage>(null);

/** The tab the open command menu is picking a tab group for (`commandMenuMovingTabAtom`). */
const movingTabAtom = atom<string | undefined>(undefined);

/** Whether the open command menu lists every tab group (`commandMenuAllTabsAtom`). */
const allTabsAtom = atom(false);

/** Whether the command menu came up already listing every tab group (`openCommandMenuOnAllTabs`). */
const openedOnAllTabsAtom = atom(false);

/** Whether that list shows the actions of the tab picked in it (`commandMenuTabActionsAtom`). */
const tabActionsAtom = atom(false);

/** Whether the arrow keys are among that list's pictures (`commandMenuInPicturesAtom`). */
const inPicturesAtom = atom(false);

export interface CommandMenuPage {
  host: string;
  /** The page's guest contents id. */
  pageId: number;
}

/**
 * Whether the command menu (Cmd+K) is open. Renderer-owned view state, so the
 * native menu's chord reaches it through the window's command stream. Opening
 * it forgets the page the last one was called up from, the tab it was picking
 * a group for, and that it listed every tab group or a tab's actions.
 */
export const commandMenuOpenAtom = atom(
  (get) => get(openAtom),
  (_get, set, open: boolean) => {
    // Left as it is on closing, so the menu goes away in the state it was in.
    if (open) {
      set(pageAtom, null);
      set(movingTabAtom, undefined);
      set(allTabsAtom, false);
      set(openedOnAllTabsAtom, false);
      set(tabActionsAtom, false);
      set(inPicturesAtom, false);
    }
    set(openAtom, open);
  },
);

/**
 * The page the command menu was called up from, if any: the menu open, or the
 * one that last closed until the next opens.
 */
export const commandMenuPageAtom = atom((get) => get(pageAtom));

/**
 * The tab, by its id, that the command menu lists tab groups to move to, in
 * place of its own rows (Move Tab to Tab Group…): of the menu open, or of the
 * one that last closed until the next opens.
 */
export const commandMenuMovingTabAtom = atom(
  (get) => get(movingTabAtom),
  (_get, set, tab: string | undefined) => {
    set(movingTabAtom, tab);
  },
);

/**
 * Whether the command menu lists every tab group, with the one picked shown
 * beside the list, in place of its own rows (All Tabs): of the menu open, or
 * of the one that last closed until the next opens.
 */
export const commandMenuAllTabsAtom = atom(
  (get) => get(allTabsAtom),
  (_get, set, allTabs: boolean) => {
    set(allTabsAtom, allTabs);
    set(openedOnAllTabsAtom, false);
    set(tabActionsAtom, false);
    set(inPicturesAtom, false);
  },
);

/**
 * Whether All Tabs lists what the tab picked and its tab group can do, in
 * place of the tab groups: of the menu open, or of the one that last closed
 * until the next opens.
 */
export const commandMenuTabActionsAtom = atom(
  (get) => get(allTabsAtom) && get(tabActionsAtom),
  (_get, set, actions: boolean) => {
    set(tabActionsAtom, actions);
  },
);

/**
 * Whether the arrow keys in All Tabs go through the pictures of the picked
 * tab group's tabs, in place of the list of tab groups.
 */
export const commandMenuInPicturesAtom = atom(
  (get) => get(inPicturesAtom),
  (_get, set, inPictures: boolean) => {
    set(inPicturesAtom, inPictures);
  },
);

/**
 * Whether the command menu has a list to go back to, which Escape and the
 * field's Back button do: from a tab's actions to the tab groups, and from
 * the tab groups to the menu's own rows when they were opened from there.
 * Setting it goes back.
 */
export const commandMenuBackAtom = atom(
  (get) =>
    get(commandMenuTabActionsAtom) ||
    (get(allTabsAtom) && !get(openedOnAllTabsAtom)),
  (get, set) => {
    if (get(commandMenuTabActionsAtom)) {
      set(tabActionsAtom, false);
    } else {
      set(commandMenuAllTabsAtom, false);
    }
  },
);

/**
 * Whether Escape has somewhere to go before it closes the menu: out from
 * among All Tabs' pictures to its list, else back (`commandMenuBackAtom`).
 * Setting it goes there.
 */
export const commandMenuEscapeAtom = atom(
  (get) => get(commandMenuInPicturesAtom) || get(commandMenuBackAtom),
  (get, set) => {
    if (get(commandMenuInPicturesAtom) && !get(commandMenuTabActionsAtom)) {
      set(inPicturesAtom, false);
    } else {
      set(commandMenuBackAtom);
    }
  },
);

/** Opens the command menu listing every tab group, with no rows of its own to go back to. */
export function openCommandMenuOnAllTabs() {
  const store = getDefaultStore();
  store.set(commandMenuOpenAtom, true);
  store.set(commandMenuAllTabsAtom, true);
  store.set(openedOnAllTabsAtom, true);
}

/** Opens the command menu over the page its chord was pressed in. */
export function openCommandMenuOverPage(page: CommandMenuPage) {
  const store = getDefaultStore();
  store.set(commandMenuOpenAtom, true);
  store.set(pageAtom, page);
}

export function toggleCommandMenu() {
  const store = getDefaultStore();
  store.set(commandMenuOpenAtom, !store.get(commandMenuOpenAtom));
}
