import { atom } from "jotai";

/**
 * Which menu of the bar the window draws for itself is open, by its value;
 * empty for none. F10 sets `MENU_BAR_FIRST`, which opens the first.
 */
export const menuBarOpenAtom = atom("");

export const MENU_BAR_FIRST = "first";
