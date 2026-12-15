import { atom, getDefaultStore } from "jotai";

const openAtom = atom(false);

/**
 * The page the open command menu was called up from, when its chord was
 * pressed in one: the menu says the chord again passes it on to the page.
 */
const pageAtom = atom<null | CommandMenuPage>(null);

/** The tab the open command menu is picking a tab group for (`commandMenuMovingTabAtom`). */
const movingTabAtom = atom<string | undefined>(undefined);

export interface CommandMenuPage {
  host: string;
  /** The page's guest contents id. */
  pageId: number;
}

/**
 * Whether the command menu (Cmd+K) is open. Renderer-owned view state, so the
 * native menu's chord reaches it through the window's command stream. Opening
 * or closing it forgets the page it was called up from and the tab it was
 * picking a group for.
 */
export const commandMenuOpenAtom = atom(
  (get) => get(openAtom),
  (_get, set, open: boolean) => {
    set(pageAtom, null);
    set(movingTabAtom, undefined);
    set(openAtom, open);
  },
);

/** The page the open command menu was called up from, if any. */
export const commandMenuPageAtom = atom((get) =>
  get(openAtom) ? get(pageAtom) : null,
);

/**
 * The tab, by its id, that the open command menu lists tab groups to move
 * to, in place of its own rows (Move Tab to Tab Group…).
 */
export const commandMenuMovingTabAtom = atom(
  (get) => (get(openAtom) ? get(movingTabAtom) : undefined),
  (_get, set, tab: string | undefined) => {
    set(movingTabAtom, tab);
  },
);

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
