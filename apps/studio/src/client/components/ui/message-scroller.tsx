import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { type DotTone, IconDot } from "@/client/components/icons/icon-with-dot";
import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import * as React from "react";

import { Button } from "./button";
import { FarRows, type KeptRows } from "./scroll-owner/far-rows";
import { FarRowsContext } from "./scroll-owner/far-rows-context";
import { type ReadingPlace, rowKeyOf } from "./scroll-owner/reading-place";
import { type ScrollOptions, ScrollOwner } from "./scroll-owner/scroll-owner";
import { Spinner } from "./spinner";

const ScrollOwnerContext = React.createContext<ScrollOwner | null>(null);

function useScrollOwner(): ScrollOwner {
  const owner = React.use(ScrollOwnerContext);
  if (!owner) {
    throw new Error("A message scroller part must be inside its provider.");
  }
  return owner;
}

/** The transcript's turns far from view, and where and how tall each row is. */
function useFarRows(): FarRows {
  const farRows = React.use(FarRowsContext);
  if (!farRows) {
    throw new Error("A message scroller part must be inside its provider.");
  }
  return farRows;
}

/**
 * Brings an element of the transcript it is in back into view
 * (`ScrollOwner.bringBackIntoView`); undefined outside a transcript.
 */
function useBringBackIntoView(): ((element: HTMLElement) => void) | undefined {
  return React.use(ScrollOwnerContext)?.bringBackIntoView;
}

/** The commands a transcript's controls reach the scroller through. */
function useMessageScroller(): {
  armSlide: ScrollOwner["armSlide"];
  open: () => void;
  releaseAutoScroll: () => void;
  scrollToEnd: (options?: { behavior?: ScrollBehavior }) => boolean;
  scrollToMessage: (messageId: string, options?: ScrollOptions) => boolean;
  scrollToStart: () => boolean;
} {
  const owner = useScrollOwner();
  return {
    armSlide: owner.armSlide,
    open: owner.open,
    releaseAutoScroll: owner.releaseAutoScroll,
    scrollToEnd: owner.scrollToEnd,
    scrollToMessage: owner.scrollToMessage,
    scrollToStart: owner.scrollToStart,
  };
}

/**
 * Holds the row `target` points at still on screen while `hold` is set, so
 * what changes above it scrolls away (`ScrollOwner.holdPin`). Where the row is
 * is read before the render that sets `hold` changes anything, which only a
 * class's `getSnapshotBeforeUpdate` can do. Draws nothing, and does nothing
 * outside a scroller.
 */
class ScrollPin extends React.Component<{
  hold: boolean;
  target: React.RefObject<HTMLElement | null>;
}> {
  static override contextType = ScrollOwnerContext;
  declare context: ScrollOwner | null;
  private held: HTMLElement | null = null;
  private isMounted = false;

  override componentDidMount() {
    this.isMounted = true;
    if (this.props.hold) {
      // A row that comes held (an answer that arrives as its turn ends) gets
      // its ref only after its children mount, so this waits for the commit
      // to finish, which is still before the owner next measures.
      queueMicrotask(() => {
        if (this.isMounted && this.props.hold && !this.held) {
          this.start(undefined);
        }
      });
    }
  }

  override getSnapshotBeforeUpdate(previous: { hold: boolean }) {
    const element = this.props.target.current;
    return !previous.hold && this.props.hold && element
      ? (this.context?.screenTopOf(element) ?? null)
      : null;
  }

  override componentDidUpdate(
    previous: { hold: boolean },
    _state: unknown,
    screenTop: number | null,
  ) {
    if (previous.hold === this.props.hold) {
      return;
    }
    if (this.props.hold) {
      this.start(screenTop ?? undefined);
    } else {
      this.stop();
    }
  }

  override componentWillUnmount() {
    this.isMounted = false;
    this.stop();
  }

  private start(screenTop: number | undefined) {
    const element = this.props.target.current;
    if (!element || !this.context) {
      return;
    }
    this.held = element;
    this.context.holdPin(element, screenTop);
  }

  private stop() {
    if (this.held) {
      this.context?.releasePin(this.held);
      this.held = null;
    }
  }

  override render() {
    return null;
  }
}

/** Whether there is more to scroll to at the start and at the end. */
function useMessageScrollerScrollable() {
  const owner = useScrollOwner();
  return React.useSyncExternalStore(
    owner.subscribe,
    owner.getScrollable,
    owner.getScrollable,
  );
}

/**
 * Whether the reader is scrolling back up through the transcript, which
 * changes only as they turn around; never outside a transcript. `forget`
 * takes them as not, until they next scroll up.
 */
function useScrollingBack(): { forget: () => void; isScrollingBack: boolean } {
  const owner = React.use(ScrollOwnerContext);
  const read = owner?.getIsScrollingBack ?? isNever;
  const isScrollingBack = React.useSyncExternalStore(
    owner?.subscribe ?? listenToNothing,
    read,
    read,
  );
  return { forget: owner?.forgetScrollingBack ?? noop, isScrollingBack };
}

const isNever = () => false;
const listenToNothing = () => noop;

/**
 * Owns a transcript's scroll position (`ScrollOwner`). `autoScroll` says
 * whether anything can still arrive at the end, so following it means
 * anything; `scrollPreviousItemPeek` is the room left above a message just
 * sent, so the end of what came before stays in sight. `kept` is what an
 * earlier drawing of the transcript left, which this one goes back to and
 * writes as its reader moves.
 */
function MessageScrollerProvider({
  autoScroll = false,
  children,
  defaultScrollPosition = "end",
  kept,
  scrollPreviousItemPeek = 64,
}: {
  autoScroll?: boolean;
  children?: React.ReactNode;
  /** Where the transcript opens, read once. */
  defaultScrollPosition?: "end" | "start";
  /** Read once. */
  kept?: { place: ReadingPlace | undefined; rows: KeptRows };
  scrollPreviousItemPeek?: number;
}) {
  const [owner] = React.useState(
    () =>
      new ScrollOwner(
        { anchorRoom: scrollPreviousItemPeek, autoScroll },
        defaultScrollPosition,
        kept,
      ),
  );
  const [farRows] = React.useState(() => new FarRows(owner.holds, kept?.rows));
  const isShown = useIsActiveTab();
  React.useLayoutEffect(() => {
    owner.updateSettings({ anchorRoom: scrollPreviousItemPeek, autoScroll });
  }, [owner, autoScroll, scrollPreviousItemPeek]);
  React.useLayoutEffect(() => {
    farRows.setShown(isShown);
  }, [farRows, isShown]);
  React.useEffect(() => {
    owner.connect();
    farRows.connect();
    return () => {
      owner.dispose();
      farRows.dispose();
    };
  }, [farRows, owner]);
  return (
    <ScrollOwnerContext value={owner}>
      <FarRowsContext value={farRows}>{children}</FarRowsContext>
    </ScrollOwnerContext>
  );
}

function MessageScroller({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) {
  const owner = useScrollOwner();
  const attach = useAttach(owner.setRoot, ref);
  return (
    <div
      className={cn(
        "group/message-scroller relative flex size-full min-h-0 flex-col overflow-hidden",
        className,
      )}
      data-slot="message-scroller"
      ref={attach}
      {...props}
    />
  );
}

// Positioning is left to the caller; this only styles the control. It
// self-disables (inert, hidden) when there is nothing to scroll toward. `busy`
// rings the button with a spinner, so a reader scrolled away from the end can
// see that content is still arriving there; the caret stays put underneath it,
// since the button does the same thing either way. `dot` puts a chat's own dot
// in its edge, in the color the chat's icon has it.
function MessageScrollerButton({
  busy = false,
  children,
  className,
  direction = "end",
  dot,
  onClick,
  ...props
}: React.ComponentProps<typeof Button> & {
  busy?: boolean;
  direction?: "end" | "start";
  dot?: DotTone | undefined;
}) {
  const owner = useScrollOwner();
  const scrollable = useMessageScrollerScrollable();
  const isActive = direction === "start" ? scrollable.start : scrollable.end;
  return (
    <Button
      className={cn(
        // Its fill and hairline are `ButtonOutline`'s, which has room for the
        // dot, so the variant's own are off.
        "relative rounded-full bg-transparent bg-none! inset-ring-0 data-[active=false]:pointer-events-none data-[active=false]:opacity-0 dark:bg-transparent dark:inset-ring-0",
        // Spelled as a variable so `cn` knows it for a shadow and drops the
        // button's own `shadow-xs`, whose translucent rings would otherwise
        // sit outside the edge. It falls below the button, clear of the notch.
        "shadow-(--shadow-lg-soft) dark:shadow-(--shadow-lg-soft)",
        className,
      )}
      data-active={isActive ? "true" : "false"}
      data-slot="message-scroller-button"
      inert={!isActive}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) {
          return;
        }
        event.currentTarget.blur();
        if (direction === "start") {
          owner.scrollToStart();
        } else {
          owner.scrollToEnd({ behavior: "smooth" });
        }
      }}
      size="icon-sm"
      tabIndex={isActive ? undefined : -1}
      type="button"
      variant="secondary"
      {...props}
    >
      <ButtonOutline isNotched={dot !== undefined} />
      {children ?? (
        <>
          <CaretDownIcon
            className={cn(
              "relative size-3",
              direction === "start" && "rotate-180",
            )}
            weight="bold"
          />
          {busy ? (
            // The ring's outer edge is its box's edge, so overhanging the
            // button by the hairline's 1px lands it exactly where the
            // elevation ring sits at rest. It passes behind a dot, with the
            // notch's gap around it.
            <span
              className="pointer-events-none absolute -inset-px"
              style={dot && { maskImage: NOTCH_CLEARING }}
            >
              <Spinner
                className="size-full text-muted-foreground"
                delay={0}
                thickness={1.5}
              />
            </span>
          ) : null}
          <span className="pointer-events-none absolute top-[1.6px] left-3 size-[18px]">
            <IconDot dot={dot} />
          </span>
          <span className="sr-only">
            {direction === "end" ? "Scroll to latest" : "Scroll to start"}
          </span>
        </>
      )}
    </Button>
  );
}

/**
 * The scroll button's outline, in its own px: a circle on its hairline, and
 * the same circle with a notch around the dot, 2px clear of it. Both have the
 * same commands, so the browser can ease one into the other.
 */
const OUTLINE = {
  notched:
    "M31.85,11.41A16.5,16.5,0,1,1,20.59,0.15C21.44,0.4,21.85,1.35,21.44,2.14C20.2,4.55,20.66,7.5,22.58,9.42C24.5,11.34,27.45,11.8,29.86,10.56C30.65,10.15,31.6,10.56,31.85,11.41Z",
  whole:
    "M31.85,11.41A16.5,16.5,0,1,1,20.59,0.15C21.39,0.38,22.17,0.67,22.92,1.02C24.69,1.84,26.29,2.96,27.67,4.33C29.04,5.71,30.16,7.31,30.98,9.08C31.33,9.83,31.62,10.61,31.85,11.41Z",
};

/** The notch in the busy ring, whose box is 1px larger than the button. */
const NOTCH_CLEARING =
  "radial-gradient(circle at 28px 6px, transparent 6px, black 6.5px)";

/**
 * The button's fill and its elevation hairline, drawn rather than styled so
 * its edge can make room for a dot. Both are opaque, as the transcript scrolls
 * under the button. A second path is the veil a hover or a press puts over it
 * (`button-press`).
 */
function ButtonOutline({ isNotched }: { isNotched: boolean }) {
  const d = isNotched ? OUTLINE.notched : OUTLINE.whole;
  const ease =
    "transition-[d] duration-300 ease-out motion-reduce:transition-none";
  return (
    <svg
      aria-hidden
      className="absolute inset-0 size-full overflow-visible"
      viewBox="0 0 32 32"
    >
      {/* The page's color in the gap around the dot, so no words show there. */}
      <circle
        className={cn(
          "fill-background transition-[r] duration-300 ease-out motion-reduce:transition-none",
          isNotched ? "[r:6px]" : "[r:0]",
        )}
        cx="27"
        cy="5"
      />
      <path
        className={cn(
          "fill-background stroke-[color-mix(in_oklab,var(--foreground)_6%,var(--background))] dark:fill-gray-800 dark:stroke-[color-mix(in_oklab,var(--foreground)_11%,var(--background))]",
          ease,
        )}
        d={d}
        strokeWidth="1"
      />
      <path className={cn("fill-(--button-veil,transparent)", ease)} d={d} />
    </svg>
  );
}

/**
 * The transcript's column. Its last child is the room the scroller leaves under
 * a message just sent, so the reply has somewhere to arrive.
 */
function MessageScrollerContent({
  children,
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) {
  const owner = useScrollOwner();
  const attach = useAttach(owner.setContent, ref);
  const attachSpacer = useAttach(owner.setSpacer);
  return (
    <div
      aria-relevant="additions"
      className={cn("isolate flex h-max flex-col gap-6", className)}
      data-slot="message-scroller-content"
      ref={attach}
      role="log"
      {...props}
    >
      {children}
      <div
        aria-hidden="true"
        data-message-scroller-spacer=""
        hidden
        ref={attachSpacer}
      />
    </div>
  );
}

// Rows deliberately avoid `content-visibility`/`contain-intrinsic-size`: paint
// containment clips content that overflows a row horizontally (hover chrome,
// shadows), which we need to stay visible. A turn far from view is a box of
// its last height instead (`FarRows`), the row itself staying as it is.
function MessageScrollerItem({
  children,
  className,
  keepDrawn = false,
  messageId,
  ref,
  scrollAnchor = false,
  style,
  turnId,
  ...props
}: React.ComponentProps<"div"> & {
  /** Never drawn as a box, however far from view. */
  keepDrawn?: boolean;
  /** Names the row, for `scrollToMessage`. */
  messageId?: string;
  /** A message the person sent, which the scroller brings near the top as it arrives. */
  scrollAnchor?: boolean;
  /** The turn the row is part of, drawn as a box with its other rows when far from view. */
  turnId?: string;
}) {
  const owner = useScrollOwner();
  const farRows = useFarRows();
  const rowKey = turnId === undefined ? undefined : rowKeyOf(turnId, messageId);
  const elementRef = React.useRef<HTMLDivElement | null>(null);
  const attach = React.useCallback(
    (element: HTMLDivElement | null) => {
      elementRef.current = element;
      assignRef(ref, element);
    },
    [ref],
  );
  React.useLayoutEffect(() => {
    const element = elementRef.current;
    owner.registerItem(messageId, element);
    return () => {
      owner.registerItem(messageId, null);
      if (element) {
        owner.unregisterElement(element);
      }
    };
  }, [owner, messageId]);
  React.useLayoutEffect(() => {
    const element = elementRef.current;
    if (turnId === undefined || !element) {
      return;
    }
    return () => {
      farRows.unregister(element);
    };
  }, [farRows, turnId]);
  React.useLayoutEffect(() => {
    const element = elementRef.current;
    if (turnId !== undefined && rowKey !== undefined && element) {
      farRows.register(turnId, rowKey, element, keepDrawn);
    }
  }, [farRows, keepDrawn, rowKey, turnId]);
  // How tall its box is while it is far from view, or none while it is drawn.
  const boxHeight = React.useSyncExternalStore(
    (listener) =>
      turnId === undefined ? noop : farRows.subscribe(turnId, listener),
    () =>
      turnId !== undefined && rowKey !== undefined && farRows.isBoxed(turnId)
        ? farRows.boxHeightOf(rowKey)
        : undefined,
  );
  const isBox = boxHeight !== undefined;
  return (
    <div
      // The column is a log, which reads out what is added to it. A turn
      // drawn again as the reader comes back to it, or a page of older ones,
      // is not news; what arrives in the turns kept drawn is.
      aria-live={turnId !== undefined && !keepDrawn ? "off" : undefined}
      className={cn("min-w-0 shrink-0", className)}
      data-message-id={messageId}
      data-message-scroller-item=""
      data-placeholder={isBox ? "" : undefined}
      data-scroll-anchor={scrollAnchor ? "true" : "false"}
      data-slot="message-scroller-item"
      data-turn-id={turnId}
      ref={attach}
      style={style}
      {...props}
    >
      {isBox ? <div style={{ height: boxHeight }} /> : children}
    </div>
  );
}

function noop() {
  // Nothing to stop listening to.
}

// The transcript is not a tab stop and never draws a focus ring. It is a
// reading surface, and a stop that shows nothing on arrival is worse than no
// stop at all. Clicking still focuses it, so the arrow keys scroll it as soon
// as a reader is in it; the ring that would otherwise follow that click is
// what `outline-none` drops.
//
// Both axes are declared, because leaving one out does not mean what it reads
// like: an axis left `visible` beside an `auto` one computes to `auto` itself.
// A transcript is a column, and anything in it that is genuinely wider than the
// column -- a table, a code block -- carries its own horizontal scroller, so
// the pane has nothing to offer sideways. Left implicit, a stray pixel of
// overflow buys a horizontal scrollbar across the foot of the conversation,
// which is invisible where scrollbars are overlays and a permanent grey band
// where they are not.
//
// The scrollbar's room is kept whether or not it shows. Where scrollbars take
// room (Windows, Linux), a first message's rows end exactly at the pane's foot,
// so a growing reply overflows until the scroll owner trims its spacer: the bar
// would come and go and rewrap the rows inside the owner's resize callback.
//
// `isolate` keeps what a message raises (a file card's `z-10` text) under the
// scroller's own overlays drawn beside the viewport, such as the top fade,
// which follow it in the tree without a z-index of their own. What floats over
// the foot is inside it instead (`MessageScrollerFoot`).
function MessageScrollerViewport({
  className,
  ref,
  tabIndex = -1,
  ...props
}: React.ComponentProps<"div">) {
  const owner = useScrollOwner();
  const farRows = useFarRows();
  const attachToOwner = useAttach(owner.setViewport, ref);
  const attach = React.useCallback(
    (element: HTMLDivElement | null) => {
      attachToOwner(element);
      farRows.setViewport(element);
    },
    [attachToOwner, farRows],
  );
  return (
    <div
      aria-label="Messages"
      className={cn(
        "isolate size-full min-h-0 min-w-0 scrollbar-thin scrollbar-color [scrollbar-gutter:stable] overflow-x-hidden overflow-y-auto overscroll-contain outline-none scroll-fade-none data-following-arrivals:[scrollbar-color:transparent_transparent]",
        className,
      )}
      data-slot="message-scroller-viewport"
      ref={attach}
      role="region"
      tabIndex={tabIndex}
      {...props}
    />
  );
}

/**
 * What floats over the foot of the transcript, such as the button to the end
 * and the fade into the composer, placed up from its bottom edge with
 * `absolute bottom-*`. It goes in the viewport after the column, so a wheel or
 * trackpad scroll over a control in it scrolls the transcript as it does
 * anywhere else: a sticky row of no height, so it sits at the viewport's foot
 * whenever the column runs past it, adds nothing to the scroll height, and is
 * never what the browser anchors the reader's place to. `isolate` on the column keeps what a message
 * raises under it.
 */
function MessageScrollerFoot({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "pointer-events-none sticky bottom-0 h-0 [overflow-anchor:none]",
        className,
      )}
      data-slot="message-scroller-foot"
      {...props}
    />
  );
}

/**
 * A ref callback that keeps its identity while what it hands the element to
 * does, so the scroller is not detached and attached again on every render.
 */
function useAttach<T>(
  attach: (element: T | null) => void,
  ref?: React.Ref<T>,
): React.RefCallback<T> {
  return React.useCallback(
    (element: T | null) => {
      attach(element);
      assignRef(ref, element);
    },
    [attach, ref],
  );
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref) {
    ref.current = value;
  }
}

export {
  MessageScroller,
  useBringBackIntoView,
  useFarRows,
  useMessageScroller,
  ScrollPin,
  useMessageScrollerScrollable,
  useScrollingBack,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerFoot,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
};
