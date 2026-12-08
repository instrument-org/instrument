import { type SidebarPlace } from "@/shared/tabs";
import { atom, getDefaultStore } from "jotai";

import { type Span, type SteadyPick, steadyPick } from "./drag/landing";

/**
 * The empty place a whole group held stands over as the pinned rows while
 * none is pinned, which takes it pinned, ringed rather than opening a room.
 */
export const PINNED_SLOT = ":pinned-slot";

/**
 * The empty well under Projects while no project is pinned, which takes a
 * well held there pinned, ringed rather than opening a room.
 */
export const WELLS_SLOT = ":wells-slot";

/**
 * Where a well held lands: among the pinned wells, in front of the well of
 * the project `next` names, or among the rows under New, in front of the
 * row or well whose first group it names; at the end without one.
 */
interface WellPlace {
  next: string | undefined;
  pinned: boolean;
}

/**
 * What letting go over the sidebar's list would do now, which the list
 * shows: a tab into the group of the row under it, which is ringed; a tab
 * or a whole group onto a folded well's head, which is ringed, into that
 * well at its top (`place`), the well staying folded; a place between
 * two rows, where a tab becomes a group of its own, shown by a line between
 * them with every row staying put, and where a whole group lands as it is,
 * in a room opened there, the rows past it moved aside; or a room a well
 * held opens among the wells or the rows under New (`wellRoom`). A room
 * before an empty slot (`PINNED_SLOT`, `WELLS_SLOT`) takes no room: the
 * slot is ringed.
 */
export type SidebarDrop =
  | { group: string; kind: "into" }
  | { kind: "well"; place: SidebarPlace; project: string }
  | {
      /** The list's item the room opens in front of (`data-drop-item`); none at the list's end. */
      before: string | undefined;
      /** How tall the room is, in the list's px: the well held, folded; none (0) at an empty slot. */
      gap: number;
      kind: "wellRoom";
      place: WellPlace;
      /** Where the room starts, from the list's top in its own px. */
      top: number;
    }
  | {
      /** The list's item the room opens in front of (`data-drop-item`); none at the list's end. */
      before: string | undefined;
      /** How tall the room is, in the list's px: the row that would land there; none (0) for the line. */
      gap: number;
      kind: "between";
      place: SidebarPlace;
      /** Where the room starts, or the middle of the line, from the list's top in its own px. */
      top: number;
    };

/** Where a drag over this window's sidebar would land, as last measured. */
export const sidebarDropAtom = atom<SidebarDrop | undefined>(undefined);

/**
 * Whether the room opens, moves and shuts at once rather than sliding: as a
 * row lifts out of the place the room takes, and as what was let go fills
 * the room.
 */
export const roomSnapsAtom = atom(false);

/** The group that has just filled a room, which takes its place in the list without arriving. */
export const filledRoomAtom = atom<string | undefined>(undefined);

/**
 * Shows where a drag over this window's sidebar lands, or that it lands
 * nowhere there, the room sliding to it.
 */
export function showDrop(drop: SidebarDrop | undefined) {
  const store = getDefaultStore();
  if (JSON.stringify(store.get(sidebarDropAtom)) !== JSON.stringify(drop)) {
    store.set(roomSnapsAtom, false);
    store.set(sidebarDropAtom, drop);
  }
}

/** How long a group that filled a room goes on not arriving. */
const FILLED_MS = 500;

let filledTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Shuts the sidebar's room at once, for what was let go in it, which
 * stands where the room was: a lifted row back in the list, or a group new
 * to it, which takes its place without arriving.
 */
export function fillRoom(group: string | undefined) {
  const store = getDefaultStore();
  store.set(roomSnapsAtom, true);
  store.set(sidebarDropAtom, undefined);
  if (group === undefined) {
    return;
  }
  store.set(filledRoomAtom, group);
  clearTimeout(filledTimer);
  filledTimer = setTimeout(() => {
    store.set(filledRoomAtom, undefined);
  }, FILLED_MS);
}

/** The space between the list's items (`gap-0.5`). */
export const LIST_GAP_PX = 2;

/**
 * The room a group's row takes in the list, its height and the space under
 * it, for a row from another window, which this one has not laid out.
 */
export const ROW_GAP_PX = 52 + LIST_GAP_PX;

/** What is carried over the list, which decides where it can land. */
export type DropCarry =
  | {
      /** A tab, files or a link land in a row's group, or as a group of their own between rows. */
      carries: "tab";
      /** Its own group, which it does not land in. */
      from: string | undefined;
      /**
       * Which gap or row the pointer at a point among the rows picks, timing
       * a rest across measures (`steadyAt`); without one, the gap alone.
       */
      pick?: (at: number, spans: readonly Span[]) => SteadyPick;
    }
  | {
      /** A whole group lands between rows, among the pinned ones or the rest. */
      carries: "group";
      /** The room it takes. */
      gap: number;
    }
  | {
      /** A well lands among the pinned wells, or among the rows under New. */
      carries: "well";
      /** The room it takes. */
      gap: number;
      /** Whether it has groups in this window, without which it has nothing to stand for under New. */
      hasGroups: boolean;
    };

/**
 * Where a well held with its head's top edge at `at` lands among `items`
 * (the list's as laid out, the well itself lifted out of them): in the room
 * between the wells, or between the rows under New for a well with groups,
 * whose edge is nearest; and with no well pinned, in the empty well under
 * Projects (`WELLS_SLOT`) when its top is nearest.
 */
function wellDropAt(
  at: number,
  carry: Extract<DropCarry, { carries: "well" }>,
  items: readonly HTMLElement[],
  list: HTMLElement,
): SidebarDrop | undefined {
  const top = (each: HTMLElement) => offsetIn(list, each);
  const bottom = (each: HTMLElement) => top(each) + each.offsetHeight;
  const keyOf = (each: HTMLElement) => each.dataset.dropItem ?? "";
  // The first item past `each` that is not inside it.
  const itemPast = (each: HTMLElement) =>
    items.find(
      (other) =>
        !each.contains(other) &&
        (each.compareDocumentPosition(other) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0,
    );
  const slots: {
    before: HTMLElement | undefined;
    isEmpty?: true;
    place: WellPlace;
    y: number;
  }[] = [];
  const wells = items.filter((each) => keyOf(each).startsWith("well:"));
  for (const each of wells) {
    slots.push({
      before: each,
      place: { next: keyOf(each).slice("well:".length), pinned: true },
      y: top(each),
    });
  }
  const emptyWell = items.find((each) => keyOf(each) === WELLS_SLOT);
  const projects = items.find((each) => keyOf(each) === ":projects");
  const lastWell = wells.at(-1) ?? projects;
  if (emptyWell) {
    slots.push({
      before: emptyWell,
      isEmpty: true,
      place: { next: undefined, pinned: true },
      y: top(emptyWell),
    });
  } else if (lastWell) {
    slots.push({
      before: itemPast(lastWell),
      place: { next: undefined, pinned: true },
      y: bottom(lastWell),
    });
  }
  const newRow = items.find((each) => keyOf(each) === ":new");
  if (carry.hasGroups && newRow) {
    const loose = items.filter((each) => each.dataset.looseItem !== undefined);
    for (const each of loose) {
      slots.push({
        before: each,
        place: { next: each.dataset.looseItem, pinned: false },
        y: top(each),
      });
    }
    slots.push({
      before: undefined,
      place: { next: undefined, pinned: false },
      y: bottom(loose.at(-1) ?? newRow),
    });
  }
  const slot = slots.reduce<(typeof slots)[number] | undefined>(
    (best, each) =>
      best === undefined || Math.abs(each.y - at) < Math.abs(best.y - at)
        ? each
        : best,
    undefined,
  );
  if (!slot) {
    return undefined;
  }
  const last = items.at(-1);
  return {
    before: slot.before?.dataset.dropItem,
    gap: slot.isEmpty ? 0 : carry.gap,
    kind: "wellRoom",
    place: slot.place,
    top: slot.before ? top(slot.before) : last ? bottom(last) + LIST_GAP_PX : 0,
  };
}

/** The gap a point among rows picks with nothing to remember, which never rests on a row. */
function gapAt(at: number, spans: readonly Span[]): SteadyPick {
  return steadyPick({ at, now: 0, spans }).pick;
}

function contains(element: Element, x: number, y: number) {
  const { bottom, left, right, top } = element.getBoundingClientRect();
  return x >= left && x < right && y >= top && y < bottom;
}

/** The list under a point in the window, if the sidebar is under it. */
function groupListAt(x: number, y: number): HTMLElement | undefined {
  const nav = [
    ...document.querySelectorAll<HTMLElement>('nav[aria-label="Tab groups"]'),
  ].find((each) => contains(each, x, y));
  return nav?.querySelector<HTMLElement>("[data-group-list]") ?? undefined;
}

/**
 * Where a thing in the list stands from the list's top, in the list's own
 * px, as laid out: a well's rows are measured from the well's own box.
 */
function offsetIn(list: HTMLElement, element: HTMLElement): number {
  let top = 0;
  let at: Element | null = element;
  while (at instanceof HTMLElement && at !== list) {
    top += at.offsetTop;
    at = at.offsetParent;
  }
  return top;
}

/**
 * Which part of the list a thing stands in: the pinned rows, a well by its
 * project, or the loose rows under New.
 */
type Section = "loose" | "pinned" | { well: string };

/** Whether two parts of the list are the same one. */
function isSameSection(a: Section, b: Section): boolean {
  return typeof a === "string" || typeof b === "string"
    ? a === b
    : a.well === b.well;
}

/**
 * One thing a tab picks among: a group's row, a well's head (the place a
 * folded well takes in), or a mark that parts two sections: the last
 * well's bottom edge or an unpinned well's (`end`, naming its last group),
 * which takes no room, and New.
 */
interface Mark {
  element: HTMLElement;
  /** A folded well's head, which takes what rests on it. */
  folded?: boolean;
  group?: string;
  kind: "end" | "group" | "head" | "new";
  section: Section;
}

interface Slot {
  /** The item the room opens in front of; none at the list's end. */
  before: HTMLElement | undefined;
  place: SidebarPlace;
  y: number;
}

/** Where a drop in a section goes, before and after the groups named. */
function placeIn(
  section: Section,
  {
    after,
    before,
  }: { after?: string | undefined; before?: string | undefined },
): SidebarPlace {
  return {
    ...(after === undefined ? {} : { after }),
    ...(before === undefined ? {} : { before }),
    pinned: section === "pinned",
    project: typeof section === "string" ? null : section.well,
  };
}

/**
 * Where something carried over the sidebar at a point lands. A tab lands as
 * a group of its own in the gap between rows nearest the pointer, the line
 * there moving on once the pointer is a little past a row's middle: in a
 * well, as the gap at a well's end, or just under a folded well's head, is
 * that well's; among the pinned rows under the wells, pinned, the last
 * well's bottom edge parting them from it; or among the loose rows, New's
 * middle parting them from what is above. It goes in the group of a row whose
 * middle the pointer has rested on (`pick`), never its own, and into a
 * folded well whose head it rests on. A whole group lands in the room
 * between rows whose edge is nearest, in an open well, the pinned rows or
 * the loose rows; at the top of an open well whose head the point is on;
 * into a folded well whose head the point is on; and with none pinned, in
 * the empty place the pinned rows show while it is held (`PINNED_SLOT`)
 * when its top is nearest. A well lands its drop in its project (its
 * box's `data-project`) and the rest at the root. A well held lands among
 * the wells or the rows under New (`wellDropAt`). Measured from the list as laid out, so the rows moved aside for
 * a room do not move the room, and in the list's own px, which the window's
 * zoom scales. Over the sidebar but not its list (its search), or over a
 * list showing search, it lands nowhere but is still over the sidebar.
 */
export function sidebarDropAt(
  x: number,
  y: number,
  carry: DropCarry,
): { drop: SidebarDrop | undefined; isOver: boolean } {
  const list = groupListAt(x, y);
  if (!list) {
    const isOver = [
      ...document.querySelectorAll('nav[aria-label="Tab groups"]'),
    ].some((each) => contains(each, x, y));
    return { drop: undefined, isOver };
  }
  const bounds = list.getBoundingClientRect();
  const zoom = list.offsetHeight > 0 ? bounds.height / list.offsetHeight : 1;
  const at = (y - bounds.top) / zoom + list.scrollTop;
  const items = [
    ...list.querySelectorAll<HTMLElement>("[data-drop-item]"),
  ].filter(
    (each) =>
      !each.hasAttribute("data-leaving") &&
      !each.hasAttribute("data-lifted") &&
      each.closest("[data-leaving]") === null,
  );
  const top = (each: HTMLElement) => offsetIn(list, each);
  const bottom = (each: HTMLElement) => top(each) + each.offsetHeight;
  const keyOf = (each: HTMLElement | undefined) => each?.dataset.dropItem;
  const wellOf = (each: HTMLElement): Section => {
    const project =
      each.parentElement?.closest<HTMLElement>("[data-project]")?.dataset
        .project;
    return project === undefined ? "loose" : { well: project };
  };
  const marks: Mark[] = items.flatMap((each): Mark[] => {
    const key = keyOf(each);
    const group = each.dataset.dropGroup;
    if (group !== undefined) {
      return [
        {
          element: each,
          group,
          kind: "group",
          section:
            each.dataset.dropSection === "pinned" ? "pinned" : wellOf(each),
        },
      ];
    }
    if (each.hasAttribute("data-well-head")) {
      return [
        {
          element: each,
          folded: each.hasAttribute("data-folded"),
          kind: "head",
          section: wellOf(each),
        },
      ];
    }
    if (key === ":new") {
      return [{ element: each, kind: "new", section: "loose" }];
    }
    return [];
  });
  const newRow = marks.find((each) => each.kind === "new")?.element;
  if (!newRow) {
    return { drop: undefined, isOver: true };
  }
  const pinned = marks.filter(
    (each) => each.kind === "group" && each.section === "pinned",
  );
  const heads = marks.filter((each) => each.kind === "head");
  const last = items.at(-1) ?? newRow;
  const room = ({ before, place }: Omit<Slot, "y">, gap: number) => ({
    drop: {
      before: keyOf(before),
      gap,
      kind: "between" as const,
      place,
      top: before ? top(before) : bottom(last) + LIST_GAP_PX,
    },
    isOver: true,
  });
  const itemAfter = (each: HTMLElement): HTMLElement | undefined =>
    items[items.indexOf(each) + 1];
  const intoWell = (head: Mark) => {
    const section = head.section;
    const project = typeof section === "string" ? "" : section.well;
    return {
      drop: {
        kind: "well" as const,
        place: placeIn(section, {}),
        project,
      },
      isOver: true,
    };
  };

  if (carry.carries === "well") {
    return { drop: wellDropAt(at, carry, items, list), isOver: true };
  }

  if (carry.carries === "tab") {
    // Over the sidebar above the list, nothing.
    if (!contains(list, x, y)) {
      return { drop: undefined, isOver: true };
    }
    // The rows in the list's order with the marks that part its sections:
    // each well's head, the last well's bottom edge before the pinned rows,
    // and New after whatever is above it, so passing a mark's middle moves
    // the line from the end of one section to the start of the next.
    const rows = marks.filter(
      (each) => each.kind !== "new" || pinned.length > 0 || heads.length > 0,
    );
    const lastWell = items.findLast(
      (each) => keyOf(each)?.startsWith("well:") === true,
    );
    const firstPinned = rows.findIndex(
      (each) => each.kind === "group" && each.section === "pinned",
    );
    if (lastWell && firstPinned !== -1) {
      rows.splice(firstPinned, 0, {
        element: lastWell,
        kind: "end",
        section: "pinned",
      });
    }
    // Each unpinned well's bottom edge parts it from the loose rows after
    // it, and a tab let go past it lands after its last group.
    for (const well of items.filter(
      (each) => keyOf(each)?.startsWith("unpinned:") === true,
    )) {
      const next = rows.findIndex(
        (each) =>
          !well.contains(each.element) &&
          (well.compareDocumentPosition(each.element) &
            Node.DOCUMENT_POSITION_FOLLOWING) !==
            0,
      );
      const lastGroup = well.querySelector<HTMLElement>("[data-unpinned-well]")
        ?.dataset.lastGroup;
      rows.splice(next === -1 ? rows.length : next, 0, {
        element: well,
        ...(lastGroup === undefined ? {} : { group: lastGroup }),
        kind: "end",
        section: "loose",
      });
    }
    const pick = (carry.pick ?? gapAt)(
      at,
      rows.map((each) => ({
        isTakeable:
          (each.kind === "group" && each.group !== carry.from) ||
          (each.kind === "head" && each.folded === true),
        size: each.kind === "end" ? 0 : each.element.offsetHeight,
        start: each.kind === "end" ? bottom(each.element) : top(each.element),
      })),
    );
    const takes = pick.kind === "into" ? rows[pick.index] : undefined;
    if (takes?.kind === "head") {
      return intoWell(takes);
    }
    if (takes?.group !== undefined) {
      return {
        drop: { group: takes.group, kind: "into" },
        isOver: true,
      };
    }
    const prev = rows[pick.index - 1];
    const next = rows[pick.index];
    // The section a gap is in: the one its row above stands in, or opens.
    const section: Section =
      prev === undefined || prev.kind === "end"
        ? (next?.section ?? "loose")
        : prev.section;
    const after =
      prev?.kind === "group" || prev?.kind === "end" ? prev.group : undefined;
    // The row under the line when it is in the line's section; past the
    // section's end the line hangs under the row above it.
    const under =
      next?.kind === "group" && isSameSection(next.section, section)
        ? next
        : undefined;
    const half = LIST_GAP_PX / 2;
    return {
      drop: {
        before: keyOf(
          under?.element ?? (prev ? itemAfter(prev.element) : next?.element),
        ),
        gap: 0,
        kind: "between",
        place: placeIn(section, { after, before: under?.group }),
        top: under
          ? top(under.element) - half
          : prev
            ? bottom(prev.element) + half
            : next
              ? top(next.element) - half
              : bottom(newRow) + half,
      },
      isOver: true,
    };
  }

  // A whole group on a folded well's head goes into it.
  const onHead = heads.find(
    (each) =>
      each.folded === true &&
      at >= top(each.element) &&
      at < bottom(each.element),
  );
  if (onHead) {
    return intoWell(onHead);
  }
  const slots: Slot[] = [];
  // Before each row of a section, and at its end: each open well's, then
  // the pinned rows', then the loose rows'. A folded well takes a group on
  // its head alone.
  const sectionSlots = (
    section: Section,
    rows: readonly Mark[],
    end: { before: HTMLElement | undefined; y: number },
  ) => {
    rows.forEach((each, index) => {
      slots.push({
        before: each.element,
        place: placeIn(section, {
          after: rows[index - 1]?.group,
          before: each.group,
        }),
        y: top(each.element),
      });
    });
    const lastRow = rows.at(-1);
    slots.push({
      before: end.before,
      place: placeIn(section, { after: lastRow?.group }),
      y: lastRow ? bottom(lastRow.element) : end.y,
    });
  };
  // An open well's first slot, by its head: a group on the head lands there.
  const firstSlots = new Map<HTMLElement, Slot>();
  for (const head of heads) {
    if (head.folded === true) {
      continue;
    }
    const rows = marks.filter(
      (each) =>
        each.kind === "group" && isSameSection(each.section, head.section),
    );
    const end = itemAfter(rows.at(-1)?.element ?? head.element);
    const first = slots.length;
    sectionSlots(head.section, rows, {
      before: end,
      y: bottom(head.element),
    });
    const slot = slots[first];
    if (slot) {
      firstSlots.set(head.element, slot);
    }
  }
  // With none pinned, the pinned rows' one slot is the empty place shown
  // for them while a group is held (`PINNED_SLOT`), which takes a group
  // whose edge is nearest its top, ringed; else it stands at New, whose
  // middle parts it from the loose rows'.
  const emptyPinned = items.find(
    (each) => each.dataset.dropItem === PINNED_SLOT,
  );
  const emptyPinnedSlot: Slot | undefined = emptyPinned && {
    before: emptyPinned,
    place: placeIn("pinned", {}),
    y: top(emptyPinned),
  };
  if (emptyPinnedSlot) {
    slots.push(emptyPinnedSlot);
  } else {
    sectionSlots("pinned", pinned, {
      before:
        items.find((each) => each.dataset.dropItem === ":divider") ?? newRow,
      y: top(newRow),
    });
  }
  sectionSlots(
    "loose",
    marks.filter((each) => each.kind === "group" && each.section === "loose"),
    { before: undefined, y: bottom(newRow) },
  );

  const onOpenHead = heads.find(
    (each) => at >= top(each.element) && at < bottom(each.element),
  );
  const headSlot = onOpenHead && firstSlots.get(onOpenHead.element);
  if (headSlot) {
    return room(headSlot, carry.gap);
  }
  const nearest = slots.reduce((best, slot) =>
    Math.abs(slot.y - at) < Math.abs(best.y - at) ? slot : best,
  );
  return room(nearest, nearest === emptyPinnedSlot ? 0 : carry.gap);
}
