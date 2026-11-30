import {
  answerCommands,
  commandTarget,
  insideViewer,
} from "@/client/lib/keyboard-place";

/**
 * The surfaces Cmd+F can open a search in. Cmd+G and Shift+Cmd+G go to the
 * same surface Cmd+F would.
 *
 * Cmd+F is a menu accelerator (it has to be: a focused `<webview>` keeps every
 * key from the window's document), so it reaches the window as a command
 * rather than a keydown, with no element attached. Each surface with a search
 * (a find bar, a filter field, a list's search) registers here, and which one
 * a press means is `commandTarget`'s rule, the one every command meaning "the
 * thing in front of you" follows.
 *
 * A surface is the nearest `[data-find-surface]` element around the target's
 * anchor, so a field in a viewer's toolbar answers for the whole viewer under
 * it.
 */
type FindTarget = {
  /** An element inside the target; null while it is not mounted. */
  anchor: () => Element | null;
  /** The keyboard is in this target although no element of its surface holds it: a browser page, whose `<webview>` is mounted on the body. */
  holdsKeyboard?: () => boolean;
  /** Cmd+G and Shift+Cmd+G: steps to the next or previous match. A target without it (a filter) opens its search instead, and the menu grays Find Next for it. */
  findAgain?: (forward: boolean) => void;
  openFind: () => void;
};

/** Adds a surface; returns its removal. */
export function registerFindTarget(target: FindTarget): () => void {
  return answerCommands({
    answers: {
      ...(target.findAgain ? { findAgain: target.findAgain } : {}),
      findInPage: target.openFind,
    },
    element: () => surfaceOf(target),
    ...(target.holdsKeyboard ? { holdsKeyboard: target.holdsKeyboard } : {}),
  });
}

/** Opens the search Cmd+F means; false when there is none on screen. */
export function openFindForKeyboard(): boolean {
  const chosen = commandTarget("findInPage");
  chosen?.findInPage?.();
  return chosen !== undefined;
}

/** Steps the search Cmd+F means, the way Cmd+G does; false when there is none on screen. */
export function findAgainForKeyboard(forward: boolean): boolean {
  const chosen = commandTarget("findInPage");
  if (chosen?.findAgain) {
    chosen.findAgain(forward);
  } else {
    chosen?.findInPage?.();
  }
  return chosen !== undefined;
}

function surfaceOf(target: FindTarget): Element | null {
  const anchor = target.anchor();
  const inside = insideViewer(anchor);
  return inside?.closest("[data-find-surface]") ?? anchor;
}
