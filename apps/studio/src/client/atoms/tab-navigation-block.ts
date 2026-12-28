import { atom, getDefaultStore } from "jotai";

/** The window's close chords: Cmd+W, Shift+Cmd+W and Close Split's. */
export type CloseChord = "closeGroup" | "closeSplit" | "closeTab";

/** What a hold runs when the person presses `chord` while it is up: a close chord, or Reopen Closed Tab's. */
export interface ChordAnswer {
  chord: CloseChord | "reopenTab";
  run: () => void;
}

/**
 * What holds the window over the tab behind it (a dialog, a draft or a chat
 * grown over the row), in the order they came up. While any does,
 * `useWindowCommands` keeps the tab chords and history off the tab behind:
 * Cmd+W asks only the innermost hold to close, Cmd+T closes them
 * all and opens the window's new tab, and the rest wait. A hold that names
 * a chord in `answers` runs it on that chord instead. See `useHoldWindow`.
 */
export const windowHoldsAtom = atom<
  readonly {
    answers?: readonly ChordAnswer[];
    close?: () => boolean | void;
    closeForLink?: () => void;
    key?: object;
    ancestors?: readonly object[];
  }[]
>([]);

/** Whether anything holds the window over the tab behind it (`windowHoldsAtom`). */
export function isWindowHeld(store = getDefaultStore()) {
  return store.get(windowHoldsAtom).length > 0;
}

/**
 * Closes what holds the window and can go without losing anything
 * (`closeForLink`), innermost first, so that what a link, a file or a
 * notification opens is not left behind it. The first hold that cannot go (a
 * question, something being typed) stays up, with everything under it.
 */
export function closeHoldsForLink(store = getDefaultStore()) {
  for (const hold of store.get(windowHoldsAtom).toReversed()) {
    if (!hold.closeForLink) {
      return;
    }
    hold.closeForLink();
  }
}

/**
 * What back does while something is holding the window, innermost last: a
 * page inside a modal registers after the modal it sits in, so back leaves
 * the page first and the modal next (see `useModalBack`). Forward runs the
 * innermost entry's `forward`, and does nothing when it has none. Neither
 * reaches the tab behind while the window is held, whether or not anything is
 * registered here.
 */
export const modalBackStackAtom = atom<
  readonly { forward: () => void; run: () => void }[]
>([]);
