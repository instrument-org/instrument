/**
 * A side's narrowest, in layout px: a page's row still fits once it has
 * folded what it folds (`ROW_FOLDS`), with room in its field for an address,
 * and most sites lay out at it, being a phone's width. A group too narrow for
 * its sides at this scrolls sideways rather than squeezing either.
 */
export const SIDE_WIDTH_MIN = 320;

/** How near the middle, in layout px, a dragged gutter settles on it. */
const SIDE_SNAP_PX = 15;

/** The left side's share of two sides nobody sized, neither of them sized as a chat. */
export const SIDE_SHARE_DEFAULT = 0.5;

/**
 * A chat's width beside a page, in layout px: its cards stop growing at 460,
 * inside the transcript's 32 of padding. Layout px scale with the window's
 * zoom, so it fits the same at any zoom.
 */
const CHAT_WIDTH = 500;

/** The narrowest a chat gives up room to, for the page beside it. */
const CHAT_WIDTH_TIGHT = 360;

/** The width a chat gives up room to keep the page beside it at, where many sites lay out past a phone's. */
const PAGE_WIDTH = 768;

/**
 * The narrower of two sides as the person dragged the gutter, at its width
 * in layout px, which it keeps as the row changes width, up to half the
 * room: past that the two shrink evenly, so it never becomes the wider.
 */
export type SideWidth = { at: 0 | 1; width: number };

/**
 * The left side's share of the room two sides split, where the gutter
 * stands: the narrower side at the width the person dragged it to, else the
 * share they dragged it to, else by which side is sized as a chat
 * (`chatSideOf`), else the middle. A chat takes the width it needs and the
 * page the rest. Where the page would be under its own width the chat gives
 * up room, down to its tightest, and never takes more than half to keep
 * that.
 */
export function sideShare({
  chatSide,
  room,
  share,
  sideWidth,
}: {
  chatSide: 0 | 1 | undefined;
  room: number;
  share: number | undefined;
  sideWidth?: SideWidth | undefined;
}) {
  if (sideWidth !== undefined && room > 0) {
    const width = Math.min(sideWidth.width / room, SIDE_SHARE_DEFAULT);
    return sideWidth.at === 0 ? width : 1 - width;
  }
  if (share !== undefined) {
    return share;
  }
  if (chatSide === undefined || room <= 0) {
    return SIDE_SHARE_DEFAULT;
  }
  const wanted = Math.min(
    Math.max(room - PAGE_WIDTH, CHAT_WIDTH_TIGHT),
    CHAT_WIDTH,
  );
  const chat = Math.min(wanted, room / 2) / room;
  return chatSide === 0 ? chat : 1 - chat;
}

/**
 * A chat's width beside a page as `sideShare` works it out, as CSS against
 * the row the two sides share (`100%`), with `gap` of the row between them:
 * so the row lays the chat out at it in the frame the row changes width,
 * with no render to wait for.
 */
export function chatWidthCss(gap: number) {
  const room = `(100% - ${gap}px)`;
  return `min(max(${room} - ${PAGE_WIDTH}px, ${CHAT_WIDTH_TIGHT}px), ${CHAT_WIDTH}px, ${room} / 2)`;
}

/**
 * A kept side's width at `width` as `sideShare` and `leftWidthAt` work it
 * out, as CSS against the row the two sides share (`100%`), with `gap` of
 * the row between them: so the row lays it out in the frame the row changes
 * width. The row never lays out below two floors, so half of it is never
 * under one.
 */
export function sideWidthCss(width: number, gap: number) {
  return `min(max(${width}px, ${SIDE_WIDTH_MIN}px), (100% - ${gap}px) / 2)`;
}

/**
 * What a gutter dragged to a share of `room` keeps: the share, and the
 * narrower side at its width, which holds still as the window resizes while
 * the wider side takes the change. A gutter on the middle keeps the sides
 * even, with no width.
 */
export function keptSplitAt(share: number, room: number) {
  if (share === SIDE_SHARE_DEFAULT || room <= 0) {
    return { share, sideWidth: undefined };
  }
  const left = leftWidthAt(share, room);
  return {
    share,
    sideWidth:
      left <= room / 2
        ? { at: 0 as const, width: left }
        : { at: 1 as const, width: room - left },
  };
}

/**
 * The left side's width at a share of the room two sides split past the
 * gutter, as the row lays it out: neither side below its narrowest, so a
 * share kept from a wider window stops at the right side's floor.
 */
export function leftWidthAt(share: number, room: number) {
  if (room < SIDE_WIDTH_MIN * 2) {
    return share * room;
  }
  return Math.min(
    Math.max(share * room, SIDE_WIDTH_MIN),
    room - SIDE_WIDTH_MIN,
  );
}

/** The share a gutter dragged to `width` keeps, settling on the middle near it. */
export function shareAt(width: number, room: number) {
  if (room <= 0) {
    return SIDE_SHARE_DEFAULT;
  }
  const clamped = Math.min(
    Math.max(width, SIDE_WIDTH_MIN),
    Math.max(room - SIDE_WIDTH_MIN, SIDE_WIDTH_MIN),
  );
  return Math.abs(clamped - room / 2) <= SIDE_SNAP_PX
    ? SIDE_SHARE_DEFAULT
    : clamped / room;
}

/**
 * Where a row scrolled sideways to `scroll`, showing `view` of it, scrolls to
 * show a side standing from `start` to `end`: the least move that shows it
 * whole, or its start when it is wider than the view.
 */
export function scrollToShow({
  end,
  scroll,
  start,
  view,
}: {
  end: number;
  scroll: number;
  start: number;
  view: number;
}) {
  if (end - start > view || start < scroll) {
    return start;
  }
  return end > scroll + view ? end - view : scroll;
}

/** How far past a side's floor, in layout px, a gutter is dragged before it pushes the rail beyond that side shut. */
const SIDE_PUSH_PX = 60;

/**
 * A gutter drag's row as it stood at the press, in the client px of the
 * press, and where it stops and pushes each rail it may push shut, with that
 * rail's width.
 */
export type GutterPushes = {
  left?: { push: number; stop: number; width: number };
  right?: { push: number; stop: number; width: number };
  room: number;
  rowLeft: number;
  zoom: number;
};

/**
 * Where a gutter dragged across a row from `rowLeft`, sharing `room` layout
 * px at `zoom`, pushes the rails beside the row, each given by its width
 * while open: a side stops at its floor, and `SIDE_PUSH_PX` past that the
 * rail on its far side goes. Read at the press and kept through the drag, so
 * a rail going or coming, which moves the row, never moves where either
 * happens. A row too narrow for two floors pushes nothing.
 */
export function gutterPushesAt({
  leftRail,
  rightRail,
  room,
  rowLeft,
  zoom,
}: {
  leftRail: number | undefined;
  rightRail: number | undefined;
  room: number;
  rowLeft: number;
  zoom: number;
}): GutterPushes {
  if (room < SIDE_WIDTH_MIN * 2) {
    return { room, rowLeft, zoom };
  }
  const leftStop = rowLeft + SIDE_WIDTH_MIN * zoom;
  const rightStop = rowLeft + (room - SIDE_WIDTH_MIN) * zoom;
  return {
    ...(leftRail === undefined
      ? {}
      : {
          left: {
            push: leftStop - SIDE_PUSH_PX * zoom,
            stop: leftStop,
            width: leftRail,
          },
        }),
    ...(rightRail === undefined
      ? {}
      : {
          right: {
            push: rightStop + SIDE_PUSH_PX * zoom,
            stop: rightStop,
            width: rightRail,
          },
        }),
    room,
    rowLeft,
    zoom,
  };
}

/**
 * Which rails a gutter drag holds shut with the pointer at client `x`: a
 * rail goes once the pointer reaches its push, and comes back once the
 * pointer is back at its side's stop, where the side stands at its floor
 * again. Between the two it stays as it was, so a pointer resting there
 * never flips it.
 */
export function pushedRails(
  pushes: GutterPushes,
  x: number,
  pushed: { left: boolean; right: boolean },
) {
  const { left, right } = pushes;
  return {
    left: left !== undefined && (pushed.left ? x < left.stop : x <= left.push),
    right:
      right !== undefined && (pushed.right ? x > right.stop : x >= right.push),
  };
}

/**
 * The left side's width and the room two sides share, in layout px, once
 * the rails a drag holds shut have slid away and the row has settled, with
 * the gutter under the pointer at client `x`. Measured against the settled
 * row rather than the row mid-slide, so the gutter ends under the pointer
 * however far the slide has come.
 */
export function gutterSettledAt(
  pushes: GutterPushes,
  x: number,
  pushed: { left: boolean; right: boolean },
) {
  const left = pushed.left ? (pushes.left?.width ?? 0) : 0;
  const right = pushed.right ? (pushes.right?.width ?? 0) : 0;
  return {
    room: pushes.room + left + right,
    width: (x - pushes.rowLeft) / pushes.zoom + left,
  };
}
