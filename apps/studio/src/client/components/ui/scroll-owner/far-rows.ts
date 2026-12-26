import { scrollTopOf } from "./layout-top";

/**
 * Which of a transcript's turns are far from view, drawn as boxes of their
 * last height, and how tall and where every row is.
 *
 * Every row stays in the column in order; a turn far from the viewport keeps
 * its rows with nothing inside them, each as tall as it last measured, so the
 * column is as tall as it was, the scroll owner still finds every row by its
 * message, and the browser's scroll anchoring keeps the reader's place when a
 * box fills in again at a slightly different height. Nothing here writes the
 * scroll position.
 *
 * A turn is a box only while all of these hold: its tab is up (a kept tab
 * behind another keeps the turns it had drawn), every row of it has been
 * measured, none of them is within the band around the viewport, nothing
 * asks to keep it drawn (the last turn, a find, a fold the scroll owner holds
 * still), and the reader holds nothing in it: the selection, the keyboard
 * focus, or an open menu.
 *
 * Heights are layout px, read from the rows' boxes as the resize observer
 * reports them, never from a rect: the window is scaled with CSS `zoom`, and
 * a rect is on-screen px. A far row keeps its own style and holds one empty
 * box as tall as its content was, so a row the browser anchors the view on
 * never changes its own height style as it is drawn again, which would stop
 * the browser keeping the view where it is for that layout. When a box's
 * width changes (a zoom, a narrower window), it takes the height it measured
 * at that width before, else grows or shrinks as the drawn rows did.
 *
 * Given the `KeptRows` of a transcript drawn before, the turns that were boxes
 * in it are boxes from the first render, at the heights they had there.
 */
export class FarRows {
  private viewport: HTMLElement | null = null;
  /** Rows by element: their turn, whether they are near, their last height. */
  private readonly rows = new Map<HTMLElement, RowState>();
  /** Each turn's rows, in no order. */
  private readonly turns = new Map<string, Set<HTMLElement>>();
  /** What else keeps a turn drawn, by who asked. */
  private readonly kept = new Map<string, ReadonlySet<string>>();
  private readonly boxed: Set<string>;
  /**
   * What each boxed turn had drawn as it boxed, for finding a box by what is
   * in it: its elements' ids and its replies' words (`data-reply-row`, what
   * a quote is taken from), whitespace aside. A turn whose rows have gone
   * stays here, for when they are drawn again.
   */
  private readonly boxedContent: Map<string, BoxedContent>;
  private boxedView: ReadonlySet<string>;
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly boxListeners = new Set<() => void>();
  private nearObserver: IntersectionObserver | null = null;
  private farObserver: IntersectionObserver | null = null;
  private sizes: ResizeObserver | null = null;
  private isShown = true;
  private frame = 0;
  private isListening = false;

  /** Asked whether a row holds something the scroll owner is keeping still. */
  constructor(
    private readonly isHeldByOwner: (row: HTMLElement) => boolean,
    private readonly keptRows: KeptRows = {
      boxed: new Map(),
      states: new Map(),
    },
  ) {
    this.boxedContent = keptRows.boxed;
    this.boxed = new Set(keptRows.boxed.keys());
    this.boxedView = new Set(this.boxed);
  }

  // -- wiring -----------------------------------------------------------------

  setViewport = (element: HTMLElement | null) => {
    if (this.viewport === element) {
      return;
    }
    this.viewport = element;
    this.observe();
  };

  /** Watches again after `dispose`, the rows and viewport it was last given. */
  connect() {
    this.observe();
    this.listen();
  }

  dispose() {
    this.nearObserver?.disconnect();
    this.farObserver?.disconnect();
    this.sizes?.disconnect();
    this.nearObserver = null;
    this.farObserver = null;
    this.sizes = null;
    cancelAnimationFrame(this.frame);
    this.unlisten();
  }

  private observe() {
    this.nearObserver?.disconnect();
    this.farObserver?.disconnect();
    this.sizes?.disconnect();
    this.sizes = new ResizeObserver((entries) => {
      this.onResize(entries);
    });
    const viewport = this.viewport;
    // Drawn on coming within two screens of the viewport, a box once past
    // three, so a reader going back and forth over the edge of the band does
    // not fill and empty the same turn.
    this.nearObserver = viewport
      ? new IntersectionObserver(
          (entries) => {
            this.onIntersect(entries, true);
          },
          {
            root: viewport,
            rootMargin: `${(NEAR_SCREENS * 100).toString()}% 0px`,
          },
        )
      : null;
    this.farObserver = viewport
      ? new IntersectionObserver(
          (entries) => {
            this.onIntersect(entries, false);
          },
          {
            root: viewport,
            rootMargin: `${(FAR_SCREENS * 100).toString()}% 0px`,
          },
        )
      : null;
    for (const row of this.rows.keys()) {
      this.sizes.observe(row);
      this.nearObserver?.observe(row);
      this.farObserver?.observe(row);
    }
  }

  /**
   * A row of `turn` as it mounts, or again as `keep`, which holds it drawn,
   * changes. `key` names the row (`rowKeyOf`).
   */
  register(turn: string, key: string, row: HTMLElement, keep: boolean) {
    const known = this.rows.get(row);
    if (known) {
      known.keep = keep;
      this.update(turn);
      return;
    }
    const was = this.boxedContent.has(turn)
      ? this.keptRows.states.get(key)
      : undefined;
    const state: RowState = {
      height: was?.height,
      inner: was?.inner,
      innerAt: new Map(was?.innerAt),
      // One drawn before as a box is far until the observers say otherwise.
      isNear: was === undefined,
      width: was?.width,
      keep,
      turn,
    };
    this.rows.set(row, state);
    this.keptRows.states.set(key, state);
    let rows = this.turns.get(turn);
    if (!rows) {
      rows = new Set();
      this.turns.set(turn, rows);
    }
    rows.add(row);
    if (this.boxed.has(turn) && (keep || was?.height === undefined)) {
      this.setBoxed(turn, false);
    }
    this.sizes ??= new ResizeObserver((entries) => {
      this.onResize(entries);
    });
    this.sizes.observe(row);
    this.nearObserver?.observe(row);
    this.farObserver?.observe(row);
    this.listen();
  }

  unregister(row: HTMLElement) {
    const state = this.rows.get(row);
    if (!state) {
      return;
    }
    this.rows.delete(row);
    this.sizes?.unobserve(row);
    this.nearObserver?.unobserve(row);
    this.farObserver?.unobserve(row);
    const rows = this.turns.get(state.turn);
    rows?.delete(row);
    if (rows?.size === 0) {
      this.turns.delete(state.turn);
      if (this.boxed.delete(state.turn)) {
        this.tellBoxed(state.turn);
      }
    } else if (this.isListening) {
      // Once a frame, not per row: a transcript going away takes its rows one
      // by one, and asking after each turn in between lays the page out again.
      this.recheck();
    }
  }

  /**
   * Whether the transcript's tab is up. While it is not, every turn stays as
   * it is: a kept tab is laid out but not looked at, and draws nothing new.
   */
  setShown(isShown: boolean) {
    if (this.isShown === isShown) {
      return;
    }
    this.isShown = isShown;
    if (isShown) {
      this.updateAll();
    }
  }

  /** Keeps `turns` drawn for `by`, in place of what it kept before. */
  keep(by: string, turns: ReadonlySet<string>) {
    const was = this.kept.get(by);
    if (turns.size === 0) {
      this.kept.delete(by);
    } else {
      this.kept.set(by, turns);
    }
    for (const turn of new Set([...(was ?? []), ...turns])) {
      this.update(turn);
    }
  }

  // -- reading ----------------------------------------------------------------

  /** Whether `turn` is drawn as boxes. */
  isBoxed = (turn: string): boolean => this.boxed.has(turn);

  /**
   * How tall the box inside a row far from view is drawn, by the row's key:
   * the height its content had when last measured, or as estimated for a new
   * width, so the row, its padding around the box, is as tall as it was.
   */
  boxHeightOf(key: string): number | undefined {
    return this.keptRows.states.get(key)?.inner;
  }

  subscribe(turn: string, listener: () => void): () => void {
    let set = this.listeners.get(turn);
    if (!set) {
      set = new Set();
      this.listeners.set(turn, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        this.listeners.delete(turn);
      }
    };
  }

  /**
   * The boxed turns, in the column's order, that had drawn an element named
   * `id` or a reply with the words `words` (whitespace aside) as they boxed:
   * where a link or a quote lands when nothing drawn has it.
   */
  boxesHaving(match: { id: string } | { words: string }): string[] {
    const turns: { row: HTMLElement; turn: string }[] = [];
    for (const [turn, content] of this.boxedContent) {
      const has =
        "id" in match
          ? content.ids.has(match.id)
          : content.words.includes(match.words.replaceAll(/\s/g, ""));
      const row = this.turns.get(turn)?.values().next().value;
      if (has && row) {
        turns.push({ row, turn });
      }
    }
    turns.sort((a, b) =>
      a.row.compareDocumentPosition(b.row) & Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1,
    );
    return turns.map(({ turn }) => turn);
  }

  /** The turns drawn as boxes, a new set each time it changes. */
  getBoxed = (): ReadonlySet<string> => this.boxedView;

  subscribeBoxed = (listener: () => void): (() => void) => {
    this.boxListeners.add(listener);
    return () => {
      this.boxListeners.delete(listener);
    };
  };

  /**
   * Every row a turn has, in the column's order: its turn, its top in the
   * viewport's scroll coordinates, its height, and whether it is a box. The
   * one place to read where each turn is without drawing it, for anything
   * that lists or marks the turns down the whole transcript.
   */
  places(): RowPlace[] {
    const viewport = this.viewport;
    if (!viewport) {
      return [];
    }
    const rows = [...this.rows.keys()].filter((row) => row.isConnected);
    rows.sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    return rows.map((row) => {
      const state = this.rows.get(row);
      return {
        height: state?.height ?? row.offsetHeight,
        isBox: state ? this.boxed.has(state.turn) : false,
        row,
        top: scrollTopOf(row, viewport),
        turn: state?.turn ?? "",
      };
    });
  }

  // -- deciding ---------------------------------------------------------------

  private onIntersect(
    entries: IntersectionObserverEntry[],
    isNearBand: boolean,
  ) {
    const touched = new Set<string>();
    for (const entry of entries) {
      const row = entry.target;
      const state = row instanceof HTMLElement ? this.rows.get(row) : undefined;
      if (!state) {
        continue;
      }
      // The near band only draws, the far band only lets go.
      if (isNearBand && entry.isIntersecting && !state.isNear) {
        state.isNear = true;
        touched.add(state.turn);
      } else if (!isNearBand && !entry.isIntersecting && state.isNear) {
        state.isNear = false;
        touched.add(state.turn);
      }
    }
    for (const turn of touched) {
      this.update(turn);
    }
  }

  private onResize(entries: ResizeObserverEntry[]) {
    const touched = new Set<string>();
    const boxes: { state: RowState; width: number }[] = [];
    // How the drawn rows' content heights went with a change of width, by
    // the width they had: what the boxes beside them are taken to do.
    const growth = new Map<number, { after: number; before: number }>();
    for (const entry of entries) {
      const row = entry.target;
      const state = row instanceof HTMLElement ? this.rows.get(row) : undefined;
      if (!state) {
        continue;
      }
      const width = Math.round(entry.contentBoxSize[0]?.inlineSize ?? 0);
      if (this.boxed.has(state.turn)) {
        boxes.push({ state, width });
        continue;
      }
      const inner = entry.contentBoxSize[0]?.blockSize ?? 0;
      if (
        state.width !== undefined &&
        state.width !== width &&
        state.inner !== undefined
      ) {
        const sum = growth.get(state.width) ?? { after: 0, before: 0 };
        sum.after += inner;
        sum.before += state.inner;
        growth.set(state.width, sum);
      }
      if (state.height === undefined) {
        touched.add(state.turn);
      }
      // Heights taken at other widths are of what it had then.
      if (state.width === width && state.inner !== inner) {
        state.innerAt.clear();
      }
      state.height = entry.borderBoxSize[0]?.blockSize ?? 0;
      state.inner = inner;
      state.width = width;
      state.innerAt.delete(width);
      state.innerAt.set(width, inner);
      // The last few widths: a zoom and back, not every step of a drag.
      for (const old of state.innerAt.keys()) {
        if (state.innerAt.size <= KEPT_WIDTHS) {
          break;
        }
        state.innerAt.delete(old);
      }
    }
    for (const turn of touched) {
      this.update(turn);
    }
    // A box keeps the height it was drawn at, but for its width: a zoom or a
    // narrower window wraps its words onto more or fewer lines.
    const rescaled = new Set<string>();
    for (const { state, width } of boxes) {
      if (rescale(state, width, growth)) {
        rescaled.add(state.turn);
      }
    }
    for (const turn of rescaled) {
      for (const listener of this.listeners.get(turn) ?? []) {
        listener();
      }
    }
  }

  private updateAll() {
    for (const turn of this.turns.keys()) {
      this.update(turn);
    }
  }

  private update(turn: string) {
    if (!this.isShown) {
      return;
    }
    this.setBoxed(turn, this.isFar(turn));
  }

  private isFar(turn: string): boolean {
    const rows = this.turns.get(turn);
    if (!rows || rows.size === 0) {
      return false;
    }
    for (const keeps of this.kept.values()) {
      if (keeps.has(turn)) {
        return false;
      }
    }
    for (const row of rows) {
      const state = this.rows.get(row);
      if (!state || state.isNear || state.keep || state.height === undefined) {
        return false;
      }
    }
    // Asked last, being the only question that reads the page.
    for (const row of rows) {
      if (this.isHeldByOwner(row) || isHeldByReader(row)) {
        return false;
      }
    }
    return true;
  }

  private setBoxed(turn: string, isBoxed: boolean) {
    if (this.boxed.has(turn) === isBoxed) {
      return;
    }
    if (isBoxed) {
      this.boxed.add(turn);
      // Read before anything is told, while the rows still have what they drew.
      const rows = [...(this.turns.get(turn) ?? [])];
      this.boxedContent.set(turn, {
        ids: new Set(
          rows.flatMap((row) =>
            [...row.querySelectorAll("[id]")].map((element) => element.id),
          ),
        ),
        words: rows
          .flatMap((row) =>
            [...row.querySelectorAll("[data-reply-row]")].map(
              (reply) => reply.textContent,
            ),
          )
          .join("")
          .replaceAll(/\s/g, ""),
      });
    } else {
      this.boxed.delete(turn);
      this.boxedContent.delete(turn);
    }
    this.tellBoxed(turn);
  }

  private tellBoxed(turn: string) {
    this.boxedView = new Set(this.boxed);
    for (const listener of this.listeners.get(turn) ?? []) {
      listener();
    }
    for (const listener of this.boxListeners) {
      listener();
    }
  }

  // -- what the reader holds ------------------------------------------------------

  /**
   * A turn the reader held when it went far is looked at again as what they
   * hold moves: the selection, the focus, a menu closing back onto its button.
   */
  private readonly recheck = () => {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.updateAll();
    });
  };

  private listen() {
    if (this.isListening || typeof document === "undefined") {
      return;
    }
    this.isListening = true;
    document.addEventListener("selectionchange", this.recheck);
    document.addEventListener("focusin", this.recheck);
    document.addEventListener("focusout", this.recheck);
  }

  private unlisten() {
    if (!this.isListening) {
      return;
    }
    this.isListening = false;
    document.removeEventListener("selectionchange", this.recheck);
    document.removeEventListener("focusin", this.recheck);
    document.removeEventListener("focusout", this.recheck);
  }
}

/** Drawn within this many viewport heights above and below the viewport. */
const NEAR_SCREENS = 2;
/** A box once further than this many. */
const FAR_SCREENS = 3;

/** How many widths a row keeps the height it measured at. */
const KEPT_WIDTHS = 4;

/**
 * What a transcript drawn again starts from: the turns that were boxes, with
 * what each had drawn, and every row's sizes, by its key.
 */
export interface KeptRows {
  boxed: Map<string, BoxedContent>;
  states: Map<string, RowState>;
}

interface BoxedContent {
  ids: ReadonlySet<string>;
  words: string;
}

interface RowState {
  /**
   * In layout px, as last measured, or for a box whose width has changed
   * since, as estimated for that width; none until it has been drawn and
   * measured.
   */
  height: number | undefined;
  /** Its content box's height, as `height` is. */
  inner: number | undefined;
  /** Its content box's width, in whole layout px, that `inner` is for. */
  width: number | undefined;
  /**
   * Its content box's height as measured at the last few widths it was drawn
   * at, since its content last changed.
   */
  innerAt: Map<number, number>;
  /** Within the band: came within `NEAR_SCREENS` and has not gone past `FAR_SCREENS`. */
  isNear: boolean;
  /** Its item asks to stay drawn. */
  keep: boolean;
  turn: string;
}

/**
 * Sets a box's heights for its new `width`: as measured there, when it was
 * drawn at that width before, else scaled as the drawn rows that had its old
 * width grew or shrank. With neither it keeps the heights it has, for the
 * width it had. Whether they changed.
 */
function rescale(
  state: RowState,
  width: number,
  growth: ReadonlyMap<number, { after: number; before: number }>,
): boolean {
  const { height, inner } = state;
  if (
    width <= 0 ||
    state.width === undefined ||
    state.width === width ||
    height === undefined ||
    inner === undefined
  ) {
    return false;
  }
  const sum = growth.get(state.width);
  const next =
    state.innerAt.get(width) ??
    (sum && sum.before > 0 ? (inner * sum.after) / sum.before : undefined);
  if (next === undefined) {
    return false;
  }
  state.height = height + next - inner;
  state.inner = next;
  state.width = width;
  return true;
}

export interface RowPlace {
  height: number;
  isBox: boolean;
  row: HTMLElement;
  /** In the viewport's scroll coordinates, in layout px. */
  top: number;
  turn: string;
}

/** Whether the selection, the keyboard focus or an open menu is in `row`. */
function isHeldByReader(row: HTMLElement): boolean {
  const active = document.activeElement;
  if (active && active !== document.body && row.contains(active)) {
    return true;
  }
  const selection = document.getSelection();
  // The range's own `collapsed`, not the selection's `isCollapsed`, which
  // Chromium answers by laying the page out.
  const range =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  if (range && !range.collapsed && range.intersectsNode(row)) {
    return true;
  }
  // A menu's or popover's button; a disclosure (a Worked row) opens in place.
  return row.querySelector('[aria-haspopup][aria-expanded="true"]') !== null;
}
