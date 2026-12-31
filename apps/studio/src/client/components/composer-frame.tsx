import { BLOCK_CLOSE, BLOCK_OPEN } from "@/client/lib/motion";
import { isPressUnderWay } from "@/client/lib/keyboard-home";
import { isLayerUp } from "@/client/lib/keyboard-place";
import { cn } from "@/client/lib/utils";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import {
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";

/**
 * What is attached, scrolling under the box's cap. The row leaves whole with
 * its last file, and the chips in it are not told they are going, so it takes
 * no press on its way out: a second one on a remove button would run the
 * removal again from the render before it left.
 */
function AttachmentsScroller({ children }: { children: React.ReactNode }) {
  const isPresent = useIsPresent();
  return (
    <div
      className="flex max-h-32 min-h-0 flex-wrap items-start gap-2 overflow-y-auto scroll-fade-y p-2"
      data-slot="composer-attachments"
      inert={!isPresent}
    >
      {children}
    </div>
  );
}

/**
 * Whether the keyboard left `box` only because the window lost it. The
 * element it was in stays the document's active one and gets it back with the
 * window, though `:focus-within` matches nothing until then.
 */
function isWindowAwayFrom(box: HTMLElement) {
  return !document.hasFocus() && box.contains(document.activeElement);
}

/**
 * Whether the box stays open though the keyboard left it: while the press
 * that took the keyboard is down, while a menu or dialog has it, and while
 * another window does. Folding then moves the chat over the box, and what was
 * pressed out from under the pointer: a menu just opened there lands under it
 * and takes the release as a pick. A window left and come back to would move
 * its chat each way.
 */
function useStaysOpen() {
  // The box while it stays open, null once it may fold.
  const [openBox, setOpenBox] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!openBox) {
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      // oxlint-disable-next-line studio/no-loose-timers -- the click a release sends, and the focus a layer gives back, come after the event looked at
      timer = setTimeout(() => {
        if (!isPressUnderWay() && !isLayerUp() && !isWindowAwayFrom(openBox)) {
          setOpenBox(null);
        }
      });
    };
    const options = { capture: true, signal: controller.signal };
    for (const type of ["blur", "pointerup", "pointercancel", "focusin"]) {
      window.addEventListener(type, look, options);
    }
    // A layer that goes with the keyboard on nothing says so by going.
    const layers = new MutationObserver(look);
    layers.observe(document.body, {
      attributeFilter: ["data-state"],
      childList: true,
      subtree: true,
    });
    look();
    return () => {
      controller.abort();
      layers.disconnect();
      clearTimeout(timer);
    };
  }, [openBox]);
  return {
    onBlur: ({ currentTarget }: FocusEvent<HTMLElement>) => {
      if (isPressUnderWay() || isLayerUp() || isWindowAwayFrom(currentTarget)) {
        setOpenBox(currentTarget);
      }
    },
    staysOpen: openBox !== null,
  };
}

/** When a box folds to one line (`ComposerFrame`'s `folds`). */
export type ComposerFolds = "until-used" | "without-keyboard";

/** A box folded to its editor's line, whenever none of its menus is open. */
const FOLDED =
  "[&:not(:has([data-state=open]))]:grid-rows-[auto_minmax(1.5rem,1fr)_auto] [&:not(:has([data-state=open]))]:pb-3 [&:not(:has([data-state=open]))_.prompt-editor]:min-h-6 [&:not(:has([data-state=open]))>[data-composer-actions]]:hidden";

/** `FOLDED`, only while the keyboard is outside the box. */
const FOLDED_WITHOUT_KEYBOARD =
  "[&:not(:focus-within):not(:has([data-state=open]))]:grid-rows-[auto_minmax(1.5rem,1fr)_auto] [&:not(:focus-within):not(:has([data-state=open]))]:pb-3 [&:not(:focus-within):not(:has([data-state=open]))_.prompt-editor]:min-h-6 [&:not(:focus-within):not(:has([data-state=open]))>[data-composer-actions]]:hidden";

/**
 * Whether the person has worked in the box since the keyboard last came into
 * it: clicked in it, typed in it or pressed Tab in it.
 */
function useIsUsed(staysOpen: boolean) {
  const [isUsed, setIsUsed] = useState(false);
  return {
    isUsed,
    onBlur: ({ currentTarget, relatedTarget }: FocusEvent<HTMLElement>) => {
      const staysInside =
        relatedTarget instanceof Node && currentTarget.contains(relatedTarget);
      if (!staysInside) {
        setIsUsed(false);
      }
    },
    onClick: () => {
      setIsUsed(true);
    },
    // The keyboard is back from a menu or a window the box stayed open for.
    onFocus: () => {
      if (staysOpen) {
        setIsUsed(true);
      }
    },
    // Tab moves on once this is drawn, so it reaches the buttons back with it.
    onKeyDown: ({ ctrlKey, key, metaKey }: KeyboardEvent<HTMLElement>) => {
      if (key === "Tab" || (key.length === 1 && !ctrlKey && !metaKey)) {
        setIsUsed(true);
      }
    },
  };
}

/**
 * The box the prompt is composed in: rows stacked around an editor that takes
 * whatever they leave.
 *
 * `maxHeight` is the only number in the layout, and the row template is what
 * answers to it, so a row can be added here without a second number kept in step
 * with the first. Budgeting the actions row as a constant is what once let a
 * long draft with a file attached paint over the buttons.
 *
 * A grid rather than a stack, because the rows are not equals: attached files
 * take the height they need, the editor takes what is left and scrolls past it,
 * and only when that leaves the editor under its floor do the files start to
 * give. Flex distributes a shortfall in proportion to what each row already
 * takes, which has no way to say which of them should give first.
 */
export function ComposerFrame({
  actions,
  actionsInto,
  attachments,
  children,
  emptied = 0,
  folds,
  maxHeight,
  overlay,
  ref,
}: {
  /**
   * The button row along the bottom. Never pushed out of the box. It is the
   * `composer` container, so a control can take less room when
   * the row is narrow.
   */
  actions: React.ReactNode;
  /**
   * An element of the host's the button row is drawn into instead, so a
   * head over the words can carry the controls; the box then ends at its
   * words. Nothing is drawn until the element exists.
   */
  actionsInto?: HTMLElement | null;
  /** Attached files, above the editor. Absent when nothing is attached. */
  attachments?: React.ReactNode;
  /** The editor. Fills the row it is given and scrolls past it. */
  children: React.ReactNode;
  /**
   * How many times the box has been emptied whole, as a send does. The row of
   * files goes at once with the words then, so the box is its own height in
   * the frame they leave it.
   */
  emptied?: number;
  /**
   * When the box is only its editor's line, with no row of buttons: while it
   * is `without-keyboard`, or `until-used`, where the keyboard landing in it
   * as its screen comes up leaves it folded, and a click, a key typed or Tab
   * in it opens it until the keyboard leaves. A menu of its own open
   * opens it either way. It folds once a press or a layer that took the
   * keyboard is over, and stays as it is while another window has the
   * keyboard.
   */
  folds?: ComposerFolds;
  /** Px, or a CSS length. Null for no cap but the host's layout. */
  maxHeight: null | number | string;
  /** Laid over the whole box, out of flow: the drop target, the re-entry ring. */
  overlay?: React.ReactNode;
  /** The box itself, for anything that has to be sized or placed against it. */
  ref?: React.Ref<HTMLDivElement>;
}) {
  const { onBlur, staysOpen } = useStaysOpen();
  const { isUsed, ...use } = useIsUsed(staysOpen);
  // The row is drawn where the host asked for it, or along the box's foot; a
  // host that named an element the page has not made yet gets no row rather
  // than one along the foot in the meantime.
  const actionsRow =
    actionsInto === undefined ? (
      <div
        className="@container/composer row-start-3 flex items-end justify-between gap-2 pt-2"
        data-composer-actions=""
        data-slot="composer-actions"
      >
        {actions}
      </div>
    ) : actionsInto === null ? null : (
      createPortal(
        <div
          className="@container/composer flex min-w-0 flex-1 items-center gap-2"
          data-composer-actions=""
          data-slot="composer-actions"
        >
          {actions}
        </div>,
        actionsInto,
      )
    );
  return (
    <div
      className={cn(
        // isolate: the overlay covers the composer and nothing beyond it.
        // relative also lifts the box over the folder tray tucked under its top
        // edge.
        "relative isolate grid w-full grid-rows-[auto_minmax(3rem,1fr)_auto]",
        // A short window's box starts at one line.
        "short:grid-rows-[auto_minmax(1.5rem,1fr)_auto]",
        folds === "without-keyboard" && !staysOpen && FOLDED_WITHOUT_KEYBOARD,
        folds === "until-used" && !staysOpen && !isUsed && FOLDED,
        // The box gives way to the host's layout: squeezed, its editor row
        // scrolls, since the host sets the floor and the room around it.
        "min-h-0 px-3 pt-3 pb-2",
        // A card of its own, its corners matching the panes it sits beside,
        // and selectable in hosts that are not.
        "rounded-[18px] bg-card shadow-[0_1px_2px_rgb(0_0_0/0.05),0_4px_12px_-4px_rgb(0_0_0/0.08)] ring-1 ring-black/6 select-text dark:ring-white/8",
      )}
      data-slot="composer-frame"
      {...use}
      onBlur={(event) => {
        // A box folded with the keyboard in it has nothing to stay open for.
        if (folds !== "until-used" || isUsed) {
          onBlur(event);
        }
        use.onBlur(event);
      }}
      ref={ref}
      style={maxHeight === null ? undefined : { maxHeight }}
    >
      {overlay}

      {/* Rows are placed rather than flowed: with nothing attached the first row
          is empty and sizes to nothing, and the editor still has to land in the
          row that can give.

          The row fades in and out at its full height. Growing it would lay out
          the transcript above the box and run its scroll pinning on every
          frame, all on the main thread. `initial={false}`: a draft restored
          with files already had them. */}
      <AnimatePresence initial={false} key={emptied}>
        {attachments && (
          // The negative margin carries the clip out past the chips, so the
          // remove buttons that sit outside them survive both it and the
          // scroller's own.
          <motion.div
            animate={{ opacity: 1 }}
            className="row-start-1 -mx-2 -mt-2 mb-2 min-h-0 overflow-hidden"
            exit={{ opacity: 0, transition: BLOCK_CLOSE }}
            initial={{ opacity: 0 }}
            key="attachments"
            transition={BLOCK_OPEN}
          >
            <AttachmentsScroller>{attachments}</AttachmentsScroller>
          </motion.div>
        )}
      </AnimatePresence>

      {/* `min-w-0`: a grid item is floored at the width of its own content,
          and a pasted link is one word as wide as a paragraph. Without this the
          row grows to fit it and the draft paints out past the box. */}
      <div className="row-start-2 flex min-h-0 min-w-0 flex-col">
        {children}
      </div>

      {actionsRow}
    </div>
  );
}
