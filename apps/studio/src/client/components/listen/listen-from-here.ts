import { type RefObject, useEffect, useEffectEvent } from "react";

/** Finds the piece of a reading to start at, by each one's first words as the page shows them. */
export type PieceFinder = (shown: readonly string[]) => number;

/** Enough of a piece's first words to tell it from the ones around it. */
const MATCHED_LETTERS = 40;

const BLOCKS = "p, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre, figure";

/**
 * What picking Listen from Here in the window's native menu reads: the place
 * in a reply the right click was over. The menu is the OS's, so the pick
 * arrives from the main process after the click has long returned.
 */
let here: (() => void) | undefined;

// Every right click forgets the last one's place on its way down, before the
// reply under the pointer names its own.
if (typeof window !== "undefined") {
  window.addEventListener(
    "contextmenu",
    () => {
      here = undefined;
    },
    { capture: true },
  );
}

/** Reads from the place the window's native menu was raised over. */
export function listenFromHere() {
  here?.();
  here = undefined;
}

/** Offers Listen from Here over the words of the reply `buttonRef` stands under. */
export function useOfferListenFromHere(
  buttonRef: RefObject<HTMLElement | null>,
  start: (from: PieceFinder) => void,
) {
  const onStart = useEffectEvent(start);
  useEffect(() => {
    const turn = buttonRef.current?.closest("[data-turn-id]");
    if (!turn) {
      return;
    }
    const onContextMenu = ({ target }: Event) => {
      if (target instanceof Element && target.closest("[data-reply-row]")) {
        const from = pieceFinder(turn, target.closest(BLOCKS) ?? target);
        here = () => {
          onStart(from);
        };
        window.api.menuListen?.();
      }
    };
    turn.addEventListener("contextmenu", onContextMenu);
    return () => {
      turn.removeEventListener("contextmenu", onContextMenu);
    };
  }, [buttonRef]);
}

/**
 * The last piece that starts at or before a block of the reply. Pieces are
 * found in the page's words one after another, so words a reply says twice
 * are each found where they stand; one the page words differently is passed
 * over.
 */
export function pieceFinder(turn: Element, block: Element): PieceFinder {
  const range = document.createRange();
  range.setStart(turn, 0);
  range.setEndBefore(block);
  const pressed = lettersOf(range.toString()).length;
  const all = lettersOf(turn.textContent);
  return (shown) => {
    let found = 0;
    let past = 0;
    for (const [index, words] of shown.entries()) {
      const letters = lettersOf(words).slice(0, MATCHED_LETTERS);
      const at = letters === "" ? -1 : all.indexOf(letters, past);
      if (at > pressed) {
        break;
      }
      if (at !== -1) {
        found = index;
        past = at + letters.length;
      }
    }
    return found;
  };
}

function lettersOf(words: string) {
  return words.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, "");
}
