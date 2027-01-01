import { isPageElement } from "@/client/lib/page-element";
import {
  SURFACE_COMMANDS,
  type SurfaceCommand,
} from "@/shared/surface-commands";
import {
  type BrowserTargetId,
  parseBrowserTargetId,
} from "@instrument-org/workspace/client";

/**
 * Marks a page's guest while a slot shows it. The pool's to set: a guest is
 * drawn on the body, outside every element of the window's own, and one put
 * away stays drawn there out of sight.
 */
export const PAGE_ON_SCREEN = "data-page-on-screen";

/**
 * Drawn, and not in a part of the screen put out of reach (`inert`); a
 * page's guest, while a slot shows it (`PAGE_ON_SCREEN`). Opacity counts only
 * when asked for: a popover or menu fades in from zero, and the keyboard its
 * opening put in it is not gone.
 */
export function isShown(element: Element, { opacity = false } = {}) {
  if (element.closest("[inert]") !== null) {
    return false;
  }
  return isPageElement(element)
    ? element.hasAttribute(PAGE_ON_SCREEN)
    : element.checkVisibility({
        opacityProperty: opacity,
        visibilityProperty: true,
      });
}

/**
 * The dialog open in front of the screen, if one is. It keeps the keyboard
 * from everything behind it. Its own focus trap can't: the window hears no
 * event as a page takes the keyboard.
 */
export function dialogInFront(): HTMLElement | null {
  return (
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-slot="dialog-content"][data-state="open"], [data-slot="alert-dialog-content"][data-state="open"]',
      ),
    ].findLast((dialog) => isShown(dialog)) ?? null
  );
}

/**
 * The side of the tab group on screen that has the keyboard, which every
 * chord meaning "the tab up" acts on, whatever holds the caret. Null while
 * no tab group is on screen.
 */
export function keyboardSide(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-app-tab-active] [data-group-side][data-keyboard]",
  );
}

/**
 * Marks the screen of the tab up in a side of the tab group up. A side draws
 * the screens it keeps behind that one too, each with its own hosted page.
 */
export const SCREEN_UP = "data-screen-up";

/**
 * The page up on a side of a tab group: the page tab the side names while it
 * shows one, or the page the file tab up draws its file as (an HTML file),
 * whose slot names it. Every chord meaning "the page up" (zoom, reload,
 * print, back and forward) reads it through `pageForChord`.
 */
export function pageOfSide(side: Element): BrowserTargetId | null {
  const tab =
    side.getAttribute("data-page-tab") ??
    side
      .querySelector(`[${SCREEN_UP}] [data-hosted-page-tab]`)
      ?.getAttribute("data-hosted-page-tab");
  return tab == null ? null : parseBrowserTargetId(tab);
}

/**
 * The side of `side`'s tab group whose page up (`pageOfSide`) is that page,
 * `side` itself or the other one, or null when neither shows it. A press in
 * the page gives that side the keyboard, and a side taking the keyboard
 * takes the caret out of the other side's page.
 */
export function sideShowingPage(
  side: Element,
  targetId: BrowserTargetId,
): Element | null {
  const sides = side
    .closest("[data-group-sides]")
    ?.querySelectorAll("[data-group-side]") ?? [side];
  return [...sides].find((each) => pageOfSide(each) === targetId) ?? null;
}

/**
 * The side of the tab group on screen that something under the pointer is
 * on: the side it is in, or for a page (`page`), whose guest is drawn on the
 * body, the side showing it. Null over anything else.
 */
export function sideUnder(
  element: Element,
  page: BrowserTargetId | null,
): HTMLElement | null {
  return page === null
    ? element.closest<HTMLElement>("[data-app-tab-active] [data-group-side]")
    : ([
        ...document.querySelectorAll<HTMLElement>(
          "[data-app-tab-active] [data-group-side]",
        ),
      ].find((side) => pageOfSide(side) === page) ?? null);
}

/** Whether an element is on the side of a tab group that does not have the keyboard. */
export function isOnSideWithoutKeyboard(element: Element) {
  const side = element.closest("[data-group-side]");
  return side !== null && !side.hasAttribute("data-keyboard");
}

/**
 * Whether a page is up on a side of the tab group on screen that does not
 * have the keyboard, which the page may then not hold: the keyboard is in
 * the side that has it, whatever a page does on its own.
 */
export function isPageOnSideWithoutKeyboard(targetId: BrowserTargetId) {
  return [
    ...document.querySelectorAll(
      "[data-app-tab-active] [data-group-side]:not([data-keyboard])",
    ),
  ].some((side) => pageOfSide(side) === targetId);
}

/**
 * Where the person is in the window's document, for a chord whose meaning
 * depends on it (Cmd+F finds in that surface): the element holding focus, or,
 * when focus is on nothing in the side with the keyboard (fallen back to the
 * body, left in the sidebar, or on the other side), that side, and with no
 * tab group on screen, the element last pressed.
 *
 * A browser page is not in this document: its `<webview>` is mounted on the
 * body, away from the panel that shows it, so a caller asks
 * `pageHoldingKeyboard()` first.
 */
export function keyboardPlace(): Element | null {
  listen();
  return placeOf({
    focused: document.activeElement,
    pressed: lastPressed,
    side: keyboardSide(),
  });
}

/** The choice behind {@link keyboardPlace}, given what it reads. */
export function placeOf({
  focused,
  pressed,
  side = null,
}: {
  focused: Element | null;
  pressed: Element | null;
  /** The side of the tab group on screen with the keyboard, if one is. */
  side?: Element | null;
}): Element | null {
  const isFocused = focused !== null && focused !== focused.ownerDocument.body;
  if (side !== null) {
    // A dialog or menu over the window holds the caret above every side.
    return isFocused &&
      (side.contains(focused) ||
        focused.closest("[role=dialog], [role=alertdialog], [role=menu]"))
      ? focused
      : side;
  }
  if (isFocused) {
    return focused;
  }
  return pressed?.isConnected ? pressed : null;
}

let lastPressed: Element | null = null;
let isListening = false;

function listen() {
  if (isListening) {
    return;
  }
  isListening = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      lastPressed = event.target instanceof Element ? event.target : null;
    },
    { capture: true },
  );
}

export type ZoomChord = "zoomIn" | "zoomOut" | "zoomReset";

/**
 * What a surface on screen does for the window's commands that mean "the
 * thing in front of you", each a menu item with its chord. The menu grays
 * an item nothing on screen answers (`commandsAnswered`).
 */
export type CommandAnswers = {
  bookmarkTab?: () => void;
  chooseModel?: () => void;
  dictate?: () => void;
  fileInfo?: () => void;
  /** Cmd+G and Shift+Cmd+G: the next or previous match, for a search that has matches to step through. */
  findAgain?: (forward: boolean) => void;
  findInPage?: () => void;
  /** The page again past its cache, which answers wherever Save Page As… does. */
  hardReload?: () => void;
  printPage?: () => void;
  reloadPage?: () => void;
  savePage?: () => void;
  /** The system's share menu for the page, which answers wherever Save Page As… does. */
  sharePage?: () => void;
  /** The page's source in a tab after it, which answers wherever Save Page As… does. */
  viewSource?: () => void;
  zoom?: (chord: ZoomChord) => void;
};

/** A surface that answers some of the commands, by the element it is drawn as. */
export type CommandSurface = {
  answers: CommandAnswers;
  /** The element it is drawn as; null while it is not mounted. */
  element: () => Element | null;
  /** The keyboard is in it although no element of it holds the caret: a page, whose `<webview>` is on the body. */
  holdsKeyboard?: () => boolean;
  /** Answers for its whole side wherever the caret is in that side, as the page up on a side does. */
  wholeSide?: boolean;
};

const surfaces: { stamp: number; surface: CommandSurface }[] = [];
let visitClock = 0;

/** Makes a surface answer its commands until the returned function is called. */
export function answerCommands(surface: CommandSurface): () => void {
  listen();
  listenForVisits();
  const entry = { stamp: 0, surface };
  surfaces.push(entry);
  noteAnswersChanged();
  return () => {
    const at = surfaces.indexOf(entry);
    if (at !== -1) {
      surfaces.splice(at, 1);
      noteAnswersChanged();
    }
  };
}

/**
 * The answers of the surface a command acts on. One rule for every such
 * command:
 *
 * 1. Only surfaces on screen count, and of a tab group's two sides only the
 *    one with the keyboard (`keyboardSide`).
 * 2. The innermost surface the keyboard is in (`keyboardPlace`, or a page
 *    holding it).
 * 3. With the caret in a dialog, only the dialog's own surfaces; with none
 *    there, nothing behind it.
 * 4. The page up on the side, which answers for the whole side.
 * 5. Of the surfaces inside what holds the caret (the side itself, with
 *    the caret on nothing there; a pane around a picture), and failing
 *    those of all in reach, the one the person was last in, else the one
 *    that came on screen last. Zoom takes only the first kind: with the
 *    caret on something that does not zoom (a list, the composer), ⌘+ is
 *    the app's zoom.
 */
export function commandTarget(
  command: SurfaceCommand,
): CommandAnswers | undefined {
  listen();
  const place = keyboardPlace();
  const chosen = chooseSurface(eligible(command), place, {
    fallback: command !== "zoom",
  });
  return chosen?.surface.answers;
}

/**
 * The commands some surface in reach answers, wherever the caret is, for the
 * menu bar to gray the rest: with the caret in a dialog, only the dialog's
 * own surfaces are in reach, as for {@link commandTarget}.
 */
export function commandsAnswered(): SurfaceCommand[] {
  const place = keyboardPlace();
  // Opacity left out: a screen fading in as the tab comes up is asked about
  // once, mid-fade.
  return SURFACE_COMMANDS.filter(
    (command) =>
      chooseSurface(eligible(command, { opacity: false }), place) !== undefined,
  );
}

function eligible(command: SurfaceCommand, { opacity = true } = {}) {
  const anySideHasKeyboard = keyboardSide() !== null;
  return surfaces.flatMap(({ stamp, surface }) => {
    const element = surface.element();
    return element !== null &&
      surface.answers[command] !== undefined &&
      !(anySideHasKeyboard && isOnSideWithoutKeyboard(element)) &&
      // Drawn, and not under something that put it out of reach.
      isShown(element, { opacity })
      ? [
          {
            element,
            holdsKeyboard: surface.holdsKeyboard?.() ?? false,
            stamp,
            surface,
            wholeSide: surface.wholeSide ?? false,
          },
        ]
      : [];
  });
}

/**
 * The choice behind {@link commandTarget}, given what it reads: entries in
 * the order they registered, all on screen and in reach.
 */
export function chooseSurface<
  Entry extends {
    element: Element;
    holdsKeyboard: boolean;
    stamp: number;
    wholeSide: boolean;
  },
>(
  entries: Entry[],
  place: Element | null,
  { fallback = true }: { fallback?: boolean } = {},
): Entry | undefined {
  const holding = entries.filter(
    (entry) =>
      entry.holdsKeyboard || (place !== null && entry.element.contains(place)),
  );
  if (holding.length > 0) {
    return holding.reduce((inner, entry) =>
      inner.element.contains(entry.element) ? entry : inner,
    );
  }
  const dialog = place?.closest('[role="dialog"], [role="alertdialog"]');
  const inReach = dialog
    ? entries.filter((entry) => dialog.contains(entry.element))
    : entries;
  const whole = inReach.findLast((entry) => entry.wholeSide);
  if (whole) {
    return whole;
  }
  const enclosed = inReach.filter(
    (entry) => place?.contains(entry.element) ?? false,
  );
  return (enclosed.length > 0 ? enclosed : fallback ? inReach : []).reduce<
    Entry | undefined
  >(
    (latest, entry) =>
      latest === undefined || entry.stamp >= latest.stamp ? entry : latest,
    undefined,
  );
}

let isListeningForVisits = false;

/** Marks a surface as visited whenever the keyboard or a press lands in it. */
function listenForVisits() {
  if (isListeningForVisits) {
    return;
  }
  isListeningForVisits = true;
  const visit = (event: Event) => {
    const into = event.target instanceof Element ? event.target : null;
    visitClock += 1;
    for (const entry of surfaces) {
      if (
        entry.surface.holdsKeyboard?.() ||
        (into !== null && entry.surface.element()?.contains(into))
      ) {
        entry.stamp = visitClock;
      }
    }
  };
  document.addEventListener("focusin", visit, { capture: true });
  document.addEventListener("pointerdown", visit, { capture: true });
}

const answersListeners = new Set<() => void>();
let answersTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Calls `listener` shortly after what the surfaces in reach answer may have
 * changed: one mounting or going, the side with the keyboard, the tab up or
 * the caret moving. Never per key.
 */
export function onAnswersChange(listener: () => void): () => void {
  answersListeners.add(listener);
  watchTabsUp();
  noteAnswersChanged();
  return () => {
    answersListeners.delete(listener);
  };
}

/** Says the tab or group up changed, for what the DOM's own marks do not show. */
function noteAnswersChanged() {
  if (answersListeners.size === 0 || answersTimer !== undefined) {
    return;
  }
  // Once things settle: a tab switch mounts and unmounts many surfaces at once.
  answersTimer = setTimeout(() => {
    answersTimer = undefined;
    for (const listener of answersListeners) {
      listener();
    }
  }, 50);
}

let tabsUpObserver: MutationObserver | undefined;

/**
 * Watches the marks that move with the side with the keyboard and the tab up,
 * and the caret, which a dialog takes and gives back.
 */
function watchTabsUp() {
  if (tabsUpObserver) {
    return;
  }
  document.addEventListener("focusin", noteAnswersChanged);
  document.addEventListener("focusout", noteAnswersChanged);
  tabsUpObserver = new MutationObserver(noteAnswersChanged);
  tabsUpObserver.observe(document.body, {
    attributeFilter: [
      "data-app-tab-active",
      "data-keyboard",
      "data-page-tab",
      "inert",
      PAGE_ON_SCREEN,
      SCREEN_UP,
    ],
    subtree: true,
  });
}

/**
 * Whether a menu, dialog or list is up, which takes a press ahead of what
 * is under it. Read as the press begins, before that layer's own listener
 * closes it.
 */
export function isLayerUp() {
  return (
    document.querySelector(
      ':is([role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"])[data-state="open"], [data-radix-focus-guard]',
    ) !== null
  );
}
