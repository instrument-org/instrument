import {
  CARRY_EASING,
  CARRY_MS,
  carryChips,
  carryWords,
  type SentFrom,
} from "@/client/lib/carry";

import { scrollTopOf } from "./layout-top";
import {
  type ScrollGeometry,
  type ScrollMode,
  type ScrollSettings,
  SAME_POSITION,
  endKept,
  endOf,
  isAtEnd,
  pinned,
  scrollableOf,
  settle,
  showsEnd,
} from "./policy";
import {
  type ReadingPlace,
  readingPlaceIn,
  scrollTopOfPlace,
} from "./reading-place";

/** What the edges show: whether there is more to scroll to at each. */
export interface Scrollable {
  end: boolean;
  start: boolean;
}

export interface ScrollOptions {
  align?: "start";
  scrollMargin?: number;
}

/** The keys that scroll a focused viewport. */
const SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);

/** How long a send waits for its message to be drawn before its slide is dropped. */
const SLIDE_WAIT_MS = 5000;
/** Below this there is nothing to see move. */
const SLIDE_MIN_PX = 4;
/** The room left between an element brought back into view and the transcript's edge. */
const BRING_BACK_ROOM = 24;
/** How long after the reader's input a scroll counts as theirs. */
const INPUT_SCROLL_MS = 300;
/** How far the reader scrolls up before they are headed back, past a finger settling on the trackpad. */
const HEADED_BACK_PX = 28;
/** How far they scroll down before they are not. */
const HEADED_ON_PX = 8;
/** How long the content may go without growing before an arrival counts as settled. */
const SETTLE_MS = 250;
/** How long the end, or the place a reader is brought back to, is held after arriving, at most, however long the content keeps growing. */
const SETTLE_MAX_MS = 4000;

/**
 * The one thing that writes a transcript's scroll position.
 *
 * It measures once and writes once per change, from the browser's own
 * callbacks for resizes and added rows, which run after layout and before
 * paint, so no frame is drawn at a position it then corrects. What it writes
 * is `settle`'s answer for the mode it is in, and the mode changes only on the
 * reader's input, a send, or a command (`policy.ts`).
 *
 * Positions are read from layout offsets rather than rects, so a transform on
 * the content (the send's slide) never enters them.
 */
export class ScrollOwner {
  private mode: ScrollMode = { kind: "follow" };
  private settings: ScrollSettings;
  private root: HTMLElement | null = null;
  private viewport: HTMLElement | null = null;
  private content: HTMLElement | null = null;
  private spacer: HTMLElement | null = null;
  private spacerHeight = 0;
  private readonly items = new Map<string, HTMLElement>();
  private readonly observed = new Set<HTMLElement>();
  private readonly anchorsSeen = new WeakSet<Element>();
  private anchorElement: HTMLElement | null = null;
  private resizes: ResizeObserver | null = null;
  private mutations: MutationObserver | null = null;
  /**
   * The row held still on screen while what is above it changes (`holdPin`),
   * and how far below the viewport's top it is held.
   */
  private pin: {
    element: HTMLElement;
    /** Held: false once a move the reader or the app asked for came, which leaves it where that put it. */
    isHeld: boolean;
    /** The reader took over: where their next scroll puts it is where it is held. */
    isRetaken: boolean;
    screenTop: number;
  } | null = null;
  private lastInputAt = Number.NEGATIVE_INFINITY;
  private pendingJump: { messageId: string; options?: ScrollOptions } | null =
    null;
  private hasOpened = false;
  /** The first message row and its top, as last seen with the view at the very top. */
  private atTop: { row: HTMLElement; top: number } | null = null;
  /**
   * Taking the end is an arrival, and what arrived lays out for a while after
   * (images size themselves, cards fetch what they show), so the end is held
   * until the content stops growing, even where nothing else can arrive.
   */
  private settleQuietUntil = 0;
  /**
   * Set from a call to take the end until the next frame: rows landing with it
   * (a chat's messages arriving after its spinner) are what was being opened,
   * never a send.
   */
  private isTakingEnd = false;
  private settleCapUntil = 0;
  /**
   * From a smooth scroll to the end starting until it stops, however long that
   * is. The browser moves the position itself, so every one it passes through
   * is short of the end.
   */
  private isScrollingToEnd = false;
  private lastContentBottom = 0;
  /**
   * The viewport's size as last measured, and whether the end was in view at
   * it, so a change of size keeps the end in view for a reader who had it.
   */
  private seen: { height: number; showedEnd: boolean; width: number } | null =
    null;
  private slideArmed = false;
  /** Where the words of the message on its way stood in the box, to carry it from. */
  private sentFrom: SentFrom | undefined;
  private slideArmedTimer = 0;
  private slide: Animation | null = null;
  /** The glides still bringing up an end that is followed. */
  private readonly glides = new Set<Animation>();
  private scrollable: Scrollable = { end: false, start: false };
  /** How far the reader has scrolled without turning around: up is negative. */
  private scrolledOneWay = 0;
  /**
   * Which way the reader last scrolled, by their wheel and keys alone. The
   * scroll position also moves as rows lay out and older turns land.
   */
  private isHeadedBack = false;
  private isScrollingBack = false;
  private readonly listeners = new Set<() => void>();

  /** Where a transcript opens: at its end, or at its start. */
  private readonly opensAt: "end" | "start";
  /** Where the reader is, for the next time the transcript is drawn. */
  private readonly kept: { place: ReadingPlace | undefined };
  /**
   * The place the reader left, while they are being brought back to it: until
   * its turn is drawn, and then for as long as what is around it may still lay
   * out (`until`), unless they or a command move first.
   */
  private returning: { place: ReadingPlace; until?: number } | null;

  constructor(
    settings: ScrollSettings,
    opensAt: "end" | "start" = "end",
    kept: { place: ReadingPlace | undefined } = { place: undefined },
  ) {
    this.settings = settings;
    this.opensAt = opensAt;
    this.kept = kept;
    this.returning = kept.place ? { place: kept.place } : null;
    if (this.returning) {
      this.mode = { kind: "keep" };
    }
  }

  // -- wiring ---------------------------------------------------------------

  setRoot = (element: HTMLElement | null) => {
    this.root = element;
  };

  setViewport = (element: HTMLElement | null) => {
    if (this.viewport === element) {
      return;
    }
    this.detachViewport();
    this.viewport = element;
    if (!element) {
      return;
    }
    element.addEventListener("scroll", this.onScroll, { passive: true });
    element.addEventListener("scrollend", this.onScrollEnd);
    element.addEventListener("wheel", this.onWheel, { passive: true });
    element.addEventListener("touchmove", this.onInput, { passive: true });
    element.addEventListener("keydown", this.onKey);
    element.addEventListener("pointerdown", this.onPointer);
    this.observe(element);
    // The column's ref is attached before the viewport's, so a transcript
    // drawn whole opens here.
    if (!this.hasOpened) {
      this.onRowsChanged([]);
    }
  };

  setContent = (element: HTMLElement | null) => {
    if (this.content === element) {
      return;
    }
    this.mutations?.disconnect();
    this.content = element;
    if (!element) {
      return;
    }
    this.mutations = new MutationObserver((records) => {
      this.onRowsChanged(records);
    });
    this.mutations.observe(element, { childList: true });
    this.onRowsChanged([]);
  };

  setSpacer = (element: HTMLElement | null) => {
    this.spacer = element;
  };

  registerItem(messageId: string | undefined, element: HTMLElement | null) {
    if (element) {
      this.observe(element);
    }
    if (!messageId) {
      return;
    }
    if (element) {
      this.items.set(messageId, element);
      if (this.pendingJump?.messageId === messageId) {
        const { options } = this.pendingJump;
        this.pendingJump = null;
        this.jumpTo(element, options);
      }
    } else {
      this.items.delete(messageId);
    }
  }

  unregisterElement(element: HTMLElement) {
    this.observed.delete(element);
    this.resizes?.unobserve(element);
  }

  updateSettings(settings: ScrollSettings) {
    const wasFollowing = this.settings.autoScroll;
    this.settings = settings;
    // Something starting to arrive while the reader sits at the end: they
    // were reading the end, so the end is where they stay.
    if (!wasFollowing && settings.autoScroll && this.mode.kind === "keep") {
      const geometry = this.measure();
      if (geometry && isAtEnd(geometry)) {
        this.mode = { kind: "follow" };
      }
    }
    this.reconcile();
  }

  /** Listens again after `dispose`, to the elements it was last given. */
  connect() {
    const { content, viewport } = this;
    this.viewport = null;
    this.content = null;
    this.setViewport(viewport);
    this.setContent(content);
  }

  dispose() {
    this.detachViewport();
    this.mutations?.disconnect();
    this.resizes?.disconnect();
    this.resizes = null;
    this.observed.clear();
    this.stopSlide();
    window.clearTimeout(this.slideArmedTimer);
  }

  // -- reading ----------------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getScrollable = (): Scrollable => this.scrollable;

  /** Whether the reader is above the end and last scrolled up. */
  getIsScrollingBack = (): boolean => this.isScrollingBack;

  /** Takes the reader as not scrolling back until they next scroll up. */
  forgetScrollingBack = () => {
    this.clearHeading();
    if (this.isScrollingBack) {
      this.isScrollingBack = false;
      this.tell();
    }
  };

  /** The mode as it stands, for tests and the debug page. */
  getMode(): ScrollMode {
    return this.mode;
  }

  // -- commands ---------------------------------------------------------------

  /**
   * Where a transcript shows as it is come to: the place its reader left it at,
   * else where it opens.
   */
  open = () => {
    const at = this.returnTop();
    if (at === "waiting") {
      return;
    }
    if (at !== undefined) {
      this.reconcile();
    } else if (this.opensAt === "start") {
      this.scrollToStart();
    } else {
      this.scrollToEnd();
    }
  };

  /** To the end, following it from there while anything can arrive. */
  scrollToEnd = (options?: { behavior?: ScrollBehavior }) => {
    const viewport = this.viewport;
    if (!viewport) {
      return false;
    }
    this.stopSlide();
    this.unpin();
    this.clearHeading();
    this.mode = { kind: "follow" };
    this.kept.place = undefined;
    if (!this.isTakingEnd) {
      this.isTakingEnd = true;
      requestAnimationFrame(() => {
        this.isTakingEnd = false;
      });
    }
    const now = performance.now();
    this.settleCapUntil = now + SETTLE_MAX_MS;
    this.settleQuietUntil = now + SETTLE_MS;
    this.writeSpacer(0);
    const geometry = this.measure();
    if (geometry) {
      this.isScrollingToEnd =
        this.writeScroll(endOf(geometry), options?.behavior) &&
        options?.behavior === "smooth";
    }
    this.publish();
    return true;
  };

  scrollToStart = () => {
    if (!this.viewport) {
      return false;
    }
    this.stopSlide();
    this.unpin();
    this.mode = { kind: "keep" };
    this.writeSpacer(0);
    this.writeScroll(0);
    this.publish();
    return true;
  };

  /** Brings a message's row to the top, and leaves the reader there. */
  scrollToMessage = (messageId: string, options?: ScrollOptions) => {
    const element = this.items.get(messageId);
    if (!element) {
      this.pendingJump = { messageId, options };
      return true;
    }
    this.jumpTo(element, options);
    return true;
  };

  /**
   * Brings an element of the transcript wholly out of view back into it by
   * the least move, and leaves the reader there. One partly in view stays
   * where it is, so what the reader just pressed never moves.
   */
  bringBackIntoView = (element: HTMLElement) => {
    const viewport = this.viewport;
    if (!viewport?.contains(element)) {
      return;
    }
    const top = scrollTopOf(element, viewport);
    const bottom = top + element.offsetHeight;
    const from = viewport.scrollTop;
    const height = viewport.clientHeight;
    if (bottom > from && top < from + height) {
      return;
    }
    this.stopSlide();
    this.unpin();
    this.mode = { kind: "keep" };
    // Below the view, it rises to the foot, or to the top when it is taller.
    const to =
      top < from
        ? top - BRING_BACK_ROOM
        : Math.min(top - BRING_BACK_ROOM, bottom + BRING_BACK_ROOM - height);
    this.writeScroll(Math.max(0, to));
    this.publish();
  };

  /**
   * Leaves the reader where they are, for a control about to grow what is on
   * screen: following would carry what they opened away from under them.
   */
  releaseAutoScroll = () => {
    // What they opened grows down from where they clicked.
    this.unpin();
    if (this.mode.kind !== "keep") {
      this.mode = { kind: "keep" };
      this.publish();
    }
  };

  /**
   * Animates the move to the next message the person sends, called before it
   * is drawn. `sentFrom` is where its words and files stand in the box, which
   * the message then comes from.
   */
  armSlide = (sentFrom?: SentFrom) => {
    this.sentFrom = sentFrom;
    this.returning = null;
    this.slideArmed = !window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches;
    window.clearTimeout(this.slideArmedTimer);
    this.slideArmedTimer = window.setTimeout(() => {
      this.slideArmed = false;
    }, SLIDE_WAIT_MS);
  };

  // -- the one write -----------------------------------------------------------

  /** Measures, asks the policy, writes. Safe to call at any time. */
  reconcile = () => {
    const geometry = this.measure();
    if (!geometry) {
      return;
    }
    const now = performance.now();
    const grew = geometry.contentBottom > this.lastContentBottom;
    if (grew) {
      this.settleQuietUntil = now + SETTLE_MS;
    }
    // Still at the end the content had before it grew: the reader was
    // reading the end, so what lands there after the turn (a rating card, a
    // late picture) stays in view.
    const isGrowingAtEnd =
      grew &&
      this.lastContentBottom > 0 &&
      this.mode.kind === "follow" &&
      geometry.scrollTop + geometry.viewportHeight >=
        this.lastContentBottom - SAME_POSITION;
    this.lastContentBottom = geometry.contentBottom;
    const effective = this.effectiveSettings(now);
    const settings = isGrowingAtEnd
      ? { ...effective, autoScroll: true }
      : effective;
    let write = settle(this.mode, geometry, settings);
    const pin = this.pin;
    if (this.viewport && pin?.isHeld && pin.element.isConnected) {
      write = pinned(
        write,
        geometry,
        settings,
        scrollTopOf(pin.element, this.viewport) - pin.screenTop,
      );
    }
    const size = this.viewportSize();
    const isEndKept =
      size !== null && this.seen?.showedEnd === true && this.isResized(size);
    if (isEndKept) {
      write = endKept(write, geometry);
    }
    const back = this.returnTop(now);
    if (typeof back === "number") {
      write = {
        mode: { kind: "keep" },
        scrollTop: Math.min(back, endOf(geometry)),
        spacer: 0,
      };
    }
    if (size) {
      this.seen = { ...size, showedEnd: showsEnd(write, geometry) };
    }
    // An end followed as it grows comes up a line at a time, the first of them
    // as the reply outgrows the room under the message it answers.
    const isFollowing =
      !isEndKept &&
      write.mode.kind === "follow" &&
      (isGrowingAtEnd || (grew && this.mode.kind === "anchor"));
    this.mode = write.mode;
    if (write.mode.kind !== "anchor") {
      this.anchorElement = null;
    }
    this.writeSpacer(write.spacer);
    if (write.scrollTop !== undefined) {
      const before = geometry.scrollTop;
      this.writeScroll(write.scrollTop);
      if (isFollowing && !this.slide && this.viewport) {
        this.startGlide(this.viewport.scrollTop - before);
      }
    }
    // While the end is followed or kept in view, the held row goes where that
    // puts it, and is held from there afterwards.
    if (
      pin?.isHeld &&
      (isEndKept || (write.mode.kind === "follow" && settings.autoScroll)) &&
      pin.element.isConnected
    ) {
      pin.screenTop = this.screenTopOf(pin.element) ?? pin.screenTop;
    }
    this.publish(geometry);
  };

  /**
   * The position that brings the reader back to where they left, while that is
   * being done: `waiting` until any turn is drawn, none once it is over or
   * where the turn they were at is gone.
   */
  private returnTop(now = performance.now()): number | "waiting" | undefined {
    const { content, returning, viewport } = this;
    if (!returning) {
      return undefined;
    }
    const at =
      content && viewport
        ? scrollTopOfPlace(returning.place, content, viewport)
        : "waiting";
    if (at === "waiting") {
      return at;
    }
    returning.until ??= now + SETTLE_MAX_MS;
    if (at === "gone" || now > returning.until) {
      this.returning = null;
      return undefined;
    }
    return at;
  }

  /** Notes where the reader is, or that they are at the end. */
  private notePlace() {
    const { content, viewport } = this;
    // On the way back to a place, it stands; out of sight, nothing is known.
    if (this.returning || !content || !viewport?.clientHeight) {
      return;
    }
    const geometry = this.mode.kind === "follow" ? null : this.measure();
    this.kept.place =
      geometry && !isAtEnd(geometry)
        ? readingPlaceIn(content, viewport)
        : undefined;
  }

  /** The settings, with the end held while an arrival settles. */
  private effectiveSettings(now = performance.now()): ScrollSettings {
    const isArriving = now < this.settleQuietUntil && now < this.settleCapUntil;
    return isArriving ? { ...this.settings, autoScroll: true } : this.settings;
  }

  // -- events -----------------------------------------------------------------

  private onRowsChanged(records: readonly MutationRecord[]) {
    const content = this.content;
    if (!content) {
      return;
    }
    for (const element of this.observed) {
      if (!element.isConnected) {
        this.unregisterElement(element);
      }
    }
    for (const row of content.children) {
      if (row instanceof HTMLElement && row !== this.spacer) {
        this.observe(row);
      }
    }
    const anchors = [
      ...content.querySelectorAll<HTMLElement>(
        ':scope > [data-scroll-anchor="true"]',
      ),
    ];
    const fresh = anchors.filter((anchor) => !this.anchorsSeen.has(anchor));
    for (const anchor of fresh) {
      this.anchorsSeen.add(anchor);
    }
    // The first rows a scroller gets are a chat opening, not a send.
    if (!this.hasOpened) {
      const hasRows = [...content.children].some((row) => row !== this.spacer);
      if (this.viewport && hasRows) {
        this.hasOpened = true;
        this.open();
      }
      return;
    }
    // Nor are those that come while the reader is brought back to their place.
    if (this.isTakingEnd || this.returning) {
      this.reconcile();
      return;
    }
    const sent = fresh.at(-1);
    // One message arriving is a send. Several at once are a page of history
    // drawn in, which leaves the reader where they are.
    if (sent && fresh.length === 1 && sent === anchors.at(-1)) {
      this.anchorTo(sent);
      return;
    }
    this.keepPlaceAtTop(records);
    this.reconcile();
    this.noteTop();
  }

  /**
   * Rows drawn in above a reader at the very top leave what they were reading
   * where it was. The browser's scroll anchoring keeps the reader's place
   * anywhere else, but anchors nothing at a scroll position of 0, so the page
   * of history that loads as the reader reaches the top would push what they
   * were reading down by its height. The first message row as last seen
   * there goes back to where it was, whatever else came or went above it
   * (the loader goes with the last page).
   */
  private keepPlaceAtTop(records: readonly MutationRecord[]) {
    const viewport = this.viewport;
    const at = this.atTop;
    if (
      !viewport ||
      !at?.row.isConnected ||
      this.mode.kind !== "keep" ||
      viewport.scrollTop > SAME_POSITION / 2
    ) {
      return;
    }
    const isAbove = records.some((record) =>
      [...record.addedNodes].some(
        (node) =>
          node.compareDocumentPosition(at.row) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    );
    if (isAbove) {
      this.writeScroll(
        viewport.scrollTop + scrollTopOf(at.row, viewport) - at.top,
      );
    }
  }

  /**
   * Notes the first message row's place while the view is at the very top
   * and the row is in it. One below the view, past the room left for turns
   * not loaded yet, is nothing the reader sees: the top is what they asked
   * for, and the view stays there as the pages come in.
   */
  private noteTop() {
    const viewport = this.viewport;
    const row =
      viewport && viewport.scrollTop <= SAME_POSITION / 2
        ? this.content?.querySelector<HTMLElement>(
            ":scope > [data-message-scroller-item]",
          )
        : null;
    const top = viewport && row ? scrollTopOf(row, viewport) : undefined;
    this.atTop =
      row && viewport && top !== undefined && top < viewport.clientHeight
        ? { row, top }
        : null;
  }

  private onResize = () => {
    this.reconcile();
  };

  private onScroll = () => {
    const pin = this.pin;
    if (pin?.isRetaken && this.viewport) {
      pin.isRetaken = false;
      pin.screenTop =
        scrollTopOf(pin.element, this.viewport) - this.viewport.scrollTop;
    }
    const geometry = this.measure();
    if (!geometry) {
      return;
    }
    // Scrolling by hand back to the end picks following up again.
    if (
      this.mode.kind === "keep" &&
      performance.now() - this.lastInputAt < INPUT_SCROLL_MS &&
      isAtEnd(geometry) &&
      this.spacerHeight === 0
    ) {
      this.mode = { kind: "follow" };
    }
    if (this.mode.kind === "keep") {
      // A reader scrolling up through room the spacer left takes it away
      // behind them, so the end is never further than what is there.
      this.writeSpacer(settle(this.mode, geometry, this.settings).spacer);
    }
    // At a new size, the scroll can be the browser's own, clamping the position
    // before the resize is answered (`reconcile`).
    if (this.seen && !this.isResized(this.viewportSize())) {
      this.seen.showedEnd = isAtEnd(geometry);
    }
    this.noteTop();
    this.publish(geometry);
  };

  private onScrollEnd = () => {
    if (this.isScrollingToEnd) {
      this.isScrollingToEnd = false;
      this.publish();
    }
  };

  private onInput = () => {
    this.clearHeading();
    this.takeOver();
  };

  /**
   * A wheel takes over only when it can move the transcript: never one that
   * goes sideways, one a table or code block inside scrolls instead, one
   * pushing down past an end already reached, which fires no scroll to hand
   * following back, or one pushing down while a smooth scroll goes there.
   */
  private onWheel = (event: WheelEvent) => {
    const viewport = this.viewport;
    if (!viewport || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      return;
    }
    if (
      event.target instanceof Element &&
      scrollsInside(event.target, viewport, event.deltaY)
    ) {
      return;
    }
    const geometry = this.measure();
    if (
      event.deltaY > 0 &&
      (this.isScrollingToEnd || (geometry && isAtEnd(geometry)))
    ) {
      return;
    }
    this.noteHeading(event.deltaY);
    this.takeOver();
  };

  private onKey = (event: KeyboardEvent) => {
    this.returning = null;
    if (SCROLL_KEYS.has(event.key) && event.target === this.viewport) {
      const isUp =
        ["ArrowUp", "Home", "PageUp"].includes(event.key) ||
        (event.key === " " && event.shiftKey);
      this.noteHeading(isUp ? -HEADED_BACK_PX : HEADED_ON_PX);
      this.takeOver();
    }
  };

  private onPointer = (event: PointerEvent) => {
    this.returning = null;
    // A press on the viewport itself is its scrollbar. One on a row is not scrolling.
    if (event.target === this.viewport) {
      this.clearHeading();
      this.takeOver();
    }
  };

  private noteHeading(deltaY: number) {
    if (deltaY < 0 && (this.viewport?.scrollTop ?? 0) <= 0) {
      return;
    }
    if (this.scrolledOneWay * deltaY < 0) {
      this.scrolledOneWay = 0;
    }
    this.scrolledOneWay += deltaY;
    if (this.scrolledOneWay <= -HEADED_BACK_PX) {
      this.isHeadedBack = true;
    } else if (this.scrolledOneWay >= HEADED_ON_PX) {
      this.isHeadedBack = false;
    }
  }

  private clearHeading() {
    this.scrolledOneWay = 0;
    this.isHeadedBack = false;
  }

  private takeOver() {
    this.lastInputAt = performance.now();
    this.returning = null;
    if (this.pin) {
      this.pin.isRetaken = true;
    }
    this.stopSlide();
    // The browser carries its own smooth scroll on under the reader's wheel,
    // all the way to the end, unless another scroll takes its place.
    if (this.isScrollingToEnd && this.viewport) {
      this.isScrollingToEnd = false;
      this.viewport.scrollTo({
        behavior: "instant",
        top: this.viewport.scrollTop,
      });
    }
    if (this.mode.kind !== "keep") {
      this.mode = { kind: "keep" };
      this.publish();
    }
  }

  // -- moves ------------------------------------------------------------------

  private anchorTo(element: HTMLElement) {
    this.clearHeading();
    this.unpin();
    const viewport = this.viewport;
    const before = viewport?.scrollTop ?? 0;
    const geometry = this.measure(element);
    if (!viewport || !geometry) {
      return;
    }
    this.anchorElement = element;
    this.mode = {
      contentAtAnchor: geometry.contentBottom,
      key: element.dataset.messageId ?? "anchor",
      kind: "anchor",
    };
    this.reconcile();
    if (this.slideArmed) {
      this.slideArmed = false;
      window.clearTimeout(this.slideArmedTimer);
      this.startSlide(viewport.scrollTop - before);
      // Read with the slide begun, on whose curve it moves too, so the two
      // add up to a straight line from the box.
      if (this.sentFrom && carryWords(element, this.sentFrom)) {
        carryChips(element, this.sentFrom.chips ?? new Map());
      }
    }
  }

  private jumpTo(element: HTMLElement, options?: ScrollOptions) {
    const viewport = this.viewport;
    if (!viewport) {
      return;
    }
    this.stopSlide();
    this.unpin();
    this.mode = { kind: "keep" };
    const top = scrollTopOf(element, viewport);
    const margin = options?.scrollMargin ?? 0;
    this.writeScroll(Math.max(0, top - margin));
    this.publish();
  }

  private startSlide(distance: number) {
    const content = this.content;
    const viewport = this.viewport;
    if (!content || !viewport) {
      return;
    }
    // From far up there is nothing to keep in view, and a screenful reads as
    // the same motion where thousands of pixels in a third of a second blur.
    const room = viewport.clientHeight;
    const shown = Math.min(Math.max(distance, -room), room);
    if (Math.abs(shown) < SLIDE_MIN_PX) {
      return;
    }
    this.root?.toggleAttribute("data-sliding", true);
    this.slide = content.animate(
      { transform: [`translateY(${shown.toString()}px)`, "translateY(0)"] },
      { duration: CARRY_MS, easing: CARRY_EASING },
    );
    this.slide.onfinish = () => {
      this.slide = null;
      this.root?.toggleAttribute("data-sliding", false);
      this.publish();
    };
  }

  private startGlide(distance: number) {
    const started = glide(this.content, distance);
    if (started) {
      this.glides.add(started);
      started.onfinish = () => {
        this.glides.delete(started);
      };
    }
  }

  /** Ends a slide or a glide where it is on screen, which is where the reader is looking. */
  private stopSlide() {
    const moving = [...(this.slide ? [this.slide] : []), ...this.glides];
    const content = this.content;
    const viewport = this.viewport;
    if (moving.length === 0) {
      return;
    }
    this.slide = null;
    this.glides.clear();
    const left = content
      ? new DOMMatrixReadOnly(getComputedStyle(content).transform).m42
      : 0;
    for (const each of moving) {
      each.onfinish = null;
      each.cancel();
    }
    if (viewport) {
      viewport.scrollTop -= left;
    }
    this.root?.toggleAttribute("data-sliding", false);
  }

  // -- the pinned row ------------------------------------------------------------

  /** How far below the viewport's top a row is, in layout px. */
  screenTopOf = (element: HTMLElement): number | undefined => {
    const viewport = this.viewport;
    return viewport
      ? scrollTopOf(element, viewport) - viewport.scrollTop
      : undefined;
  };

  /**
   * Holds a row still on screen while what is above it changes, at
   * `screenTop` (where it was before the render that moved anything, when the
   * caller read it then) or where it is now.
   */
  holdPin = (element: HTMLElement, screenTop = this.screenTopOf(element)) => {
    const viewport = this.viewport;
    if (!viewport || screenTop === undefined) {
      return;
    }
    this.pin = {
      element,
      // Out of sight below, what is in view is above what moves, and holding
      // the row would carry it away.
      isHeld: screenTop < viewport.clientHeight,
      isRetaken: false,
      screenTop,
    };
  };

  /**
   * Whether `row` has what this keeps in place: the row held still while a
   * fold closes above it, or the message just sent while its reply arrives.
   */
  holds = (row: HTMLElement): boolean =>
    (this.pin !== null && row.contains(this.pin.element)) ||
    (this.mode.kind === "anchor" &&
      this.anchorElement !== null &&
      row.contains(this.anchorElement));

  /** Lets a held row go. */
  releasePin = (element: HTMLElement) => {
    if (this.pin?.element === element) {
      this.pin = null;
    }
  };

  /** Stops holding a row or a place still, for a move the reader or the app asked for. */
  private unpin() {
    this.returning = null;
    if (this.pin) {
      this.pin.isHeld = false;
    }
  }

  // -- measuring and writing -----------------------------------------------------

  private measure(anchor = this.anchorElement): ScrollGeometry | null {
    const viewport = this.viewport;
    const content = this.content;
    if (!viewport || !content) {
      return null;
    }
    const style = getComputedStyle(content);
    const contentBottom =
      scrollTopOf(content, viewport) +
      layoutHeight(content, style) -
      this.spacerHeight;
    return {
      ...(anchor?.isConnected && {
        anchorTop: scrollTopOf(anchor, viewport),
      }),
      bottomInset: Number.parseFloat(style.paddingBottom) || 0,
      contentBottom,
      scrollTop: viewport.scrollTop,
      spacer: this.spacerHeight,
      topInset: Number.parseFloat(style.paddingTop) || 0,
      viewportHeight: viewport.clientHeight,
    };
  }

  /**
   * The viewport's outer size, which a scrollbar coming in does not change, or
   * none while it is not laid out.
   */
  private viewportSize() {
    const height = this.viewport?.offsetHeight ?? 0;
    const width = this.viewport?.offsetWidth ?? 0;
    return height > 0 && width > 0 ? { height, width } : null;
  }

  private isResized(size: { height: number; width: number } | null): boolean {
    return (
      this.seen !== null &&
      (size?.height !== this.seen.height || size.width !== this.seen.width)
    );
  }

  private writeSpacer(height: number) {
    const spacer = this.spacer;
    const next = Math.max(0, Math.ceil(height));
    if (!spacer || next === this.spacerHeight) {
      return;
    }
    this.spacerHeight = next;
    spacer.hidden = next === 0;
    spacer.style.height = `${next.toString()}px`;
    // The content's gap would otherwise come with it.
    const gap = spacer.parentElement
      ? Number.parseFloat(getComputedStyle(spacer.parentElement).rowGap) || 0
      : 0;
    spacer.style.marginTop = next > 0 ? `${(-gap).toString()}px` : "";
  }

  /** Whether there was anywhere to move to. */
  private writeScroll(top: number, behavior: ScrollBehavior = "instant") {
    const viewport = this.viewport;
    if (!viewport) {
      return false;
    }
    if (Math.abs(viewport.scrollTop - top) <= SAME_POSITION / 2) {
      return false;
    }
    if (behavior === "smooth") {
      viewport.scrollTo({ behavior, top });
    } else {
      viewport.scrollTop = top;
    }
    return true;
  }

  private publish(geometry = this.measure()) {
    if (!geometry) {
      return;
    }
    // Before the edges are told, so who hears the end was reached finds no
    // place kept above it.
    this.notePlace();
    const settings = this.effectiveSettings();
    const next = scrollableOf(this.mode, geometry, settings);
    // Following an end that is still growing scrolls once per line, and an
    // overlay scrollbar shows and fades with each of those: the viewport says
    // so, and the transcript keeps its thumb clear while it does.
    this.viewport?.toggleAttribute(
      "data-following-arrivals",
      this.mode.kind === "follow" && settings.autoScroll,
    );
    // On its way to the end already, by a slide or by the browser's own scroll,
    // there is nothing to offer a scroll to.
    if (this.slide || (this.isScrollingToEnd && this.mode.kind === "follow")) {
      next.end = false;
    }
    for (const element of [this.root, this.viewport]) {
      if (!element) {
        continue;
      }
      const edges = [next.start && "start", next.end && "end"]
        .filter(Boolean)
        .join(" ");
      if (edges) {
        element.setAttribute("data-scrollable", edges);
      } else {
        element.removeAttribute("data-scrollable");
      }
      element.dataset.scrollMode = this.mode.kind;
    }
    const isScrollingBack = this.isHeadedBack && next.end;
    const isSameScrollable =
      next.end === this.scrollable.end && next.start === this.scrollable.start;
    if (isSameScrollable && isScrollingBack === this.isScrollingBack) {
      return;
    }
    if (!isSameScrollable) {
      this.scrollable = next;
    }
    this.isScrollingBack = isScrollingBack;
    this.tell();
  }

  private tell() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private observe(element: HTMLElement) {
    if (this.observed.has(element)) {
      return;
    }
    this.resizes ??= new ResizeObserver(this.onResize);
    this.observed.add(element);
    this.resizes.observe(element);
  }

  private detachViewport() {
    const viewport = this.viewport;
    if (!viewport) {
      return;
    }
    viewport.removeEventListener("scroll", this.onScroll);
    viewport.removeEventListener("scrollend", this.onScrollEnd);
    this.isScrollingToEnd = false;
    viewport.removeEventListener("wheel", this.onWheel);
    viewport.removeEventListener("touchmove", this.onInput);
    viewport.removeEventListener("keydown", this.onKey);
    viewport.removeEventListener("pointerdown", this.onPointer);
    this.unregisterElement(viewport);
  }
}

/** How long what is on screen takes to reach where it goes. */
const GLIDE_MS = 240;
/** The furthest a glide goes: past it, a move is a jump to somewhere else. */
const GLIDE_MAX_PX = 160;

/**
 * Brings a transcript's content to where it is laid out from `distance` below,
 * on top of any glide still going, so one that starts under another goes on
 * from where the reader sees it.
 */
export function glide(
  content: HTMLElement | null,
  distance: number,
): Animation | undefined {
  if (
    !content ||
    Math.abs(distance) < SLIDE_MIN_PX ||
    Math.abs(distance) > GLIDE_MAX_PX ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return undefined;
  }
  return content.animate(
    { transform: [`translateY(${distance.toString()}px)`, "translateY(0)"] },
    { composite: "add", duration: GLIDE_MS, easing: CARRY_EASING },
  );
}

/**
 * An element's border-box height in layout px, fractions kept. `offsetHeight`
 * rounds it, and a spacer sized from a content height rounded up leaves the
 * scroll range up to half a pixel short of an anchored message's place, which
 * the browser then clamps the position to: the transcript shifts a device
 * pixel and back as each line of a reply lands.
 */
function layoutHeight(element: HTMLElement, style: CSSStyleDeclaration) {
  const height = Number.parseFloat(style.height);
  if (!Number.isFinite(height)) {
    return element.offsetHeight;
  }
  if (style.boxSizing === "border-box") {
    return height;
  }
  return (
    height +
    (Number.parseFloat(style.paddingTop) || 0) +
    (Number.parseFloat(style.paddingBottom) || 0) +
    (Number.parseFloat(style.borderTopWidth) || 0) +
    (Number.parseFloat(style.borderBottomWidth) || 0)
  );
}

/** Whether an element between `target` and the viewport scrolls by `deltaY` itself. */
export function scrollsInside(
  target: Element,
  viewport: HTMLElement,
  deltaY: number,
): boolean {
  for (
    let at: Element | null = target;
    at && at !== viewport;
    at = at.parentElement
  ) {
    if (at.scrollHeight <= at.clientHeight + 1) {
      continue;
    }
    const overflow = getComputedStyle(at).overflowY;
    if (overflow !== "auto" && overflow !== "scroll") {
      continue;
    }
    if (
      deltaY < 0
        ? at.scrollTop > 0
        : at.scrollTop + at.clientHeight < at.scrollHeight - 1
    ) {
      return true;
    }
  }
  return false;
}
