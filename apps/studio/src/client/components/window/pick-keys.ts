import { commandKeyHeld } from "@/client/lib/utils";
import { useEffect, useState } from "react";

import { type PickPlace } from "./open-ask";

/** The keys held as a pick is made, as `pickPlaceOf` reads them. */
type HeldKeys = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

/**
 * Where a pick in ⌘K or the address field goes by the keys held, as a
 * link's click reads them: the command key a new tab, with Shift or not,
 * Shift alone a window of its own, else in place.
 */
export function pickPlaceOf(keys: HeldKeys): PickPlace {
  if (commandKeyHeld(keys)) {
    return "newTab";
  }
  return keys.shiftKey ? "newWindow" : "here";
}

/** What the lit row says while a held key sends its pick somewhere other than in place. */
export const PICK_PLACE_LABELS = {
  newTab: "Open in New Tab",
  newWindow: "Open in New Window",
  openTab: "Switch to Tab",
} as const satisfies Record<"openTab" | Exclude<PickPlace, "here">, string>;

/**
 * Where a pick made now would go by the keys held (`pickPlaceOf`), read
 * while `active`, so the lit row says so before Return is pressed.
 */
export function useHeldPickPlace(active: boolean): PickPlace {
  const [place, setPlace] = useState<PickPlace>("here");
  useEffect(() => {
    if (!active) {
      return;
    }
    const noteKeys = (event: KeyboardEvent) => {
      setPlace(pickPlaceOf(event));
    };
    const letGo = () => {
      setPlace("here");
    };
    window.addEventListener("keydown", noteKeys, true);
    window.addEventListener("keyup", noteKeys, true);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", noteKeys, true);
      window.removeEventListener("keyup", noteKeys, true);
      window.removeEventListener("blur", letGo);
      letGo();
    };
  }, [active]);
  return active ? place : "here";
}
