import {
  type SlowInteractions,
  WORST_INTERACTIONS,
} from "@/shared/slow-interactions";

/** The least Chromium's Event Timing reports, and the observer's threshold. */
export const EVENT_THRESHOLD_MS = 16;

/** A key in a text field shows its letter within two frames at 60 Hz. */
const KEY_BUDGET_MS = 33;

/** Any other press or key shows it was taken within this. */
const PRESS_BUDGET_MS = 50;

/** How many ancestors a control's description looks through. */
const DESCRIBE_DEPTH = 4;

/**
 * Attributes whose value the app's code sets from a fixed list, so the value
 * says what the control is and nothing about what it shows.
 */
const NAMED_BY_VALUE = new Set(["data-sidebar", "data-slot", "data-testid"]);

/** The parts of `PerformanceEventTiming` read here, which TypeScript's DOM types leave out. */
export type EventEntry = {
  duration: number;
  interactionId: number;
  name: string;
  processingEnd: number;
  processingStart: number;
  startTime: number;
  target: Node | null;
};

/** An entry's timings, without the element it holds on to. */
type Timings = Omit<EventEntry, "target">;

type Kept = { entry: Timings; target: string };

/** The long frame that handled an input, as its line describes it. */
export type FrameOf = (
  entry: Pick<EventEntry, "processingStart" | "startTime">,
) => SlowInteractions["worst"][number]["frame"];

/**
 * Keeps one stretch's slow interactions: their count and the slowest few,
 * each with its control described as the entry arrives, while it is still on
 * screen.
 */
export function createInteractionTally() {
  let ids = new Set<number>();
  let over100 = new Set<number>();
  let maxMs = 0;
  let worst: Kept[] = [];
  let countFrom: number | undefined;
  return {
    /** Takes the entries an observer hands over; true when one was slow. */
    add(entries: readonly EventEntry[]) {
      let isSlow = false;
      for (const entry of entries) {
        if (entry.interactionId === 0 || entry.duration <= budgetOf(entry)) {
          continue;
        }
        isSlow = true;
        if (ids.size === 0) {
          // Counted from this one, which Chromium has already counted.
          countFrom = (interactionCount() ?? 1) - 1;
        }
        ids.add(entry.interactionId);
        if (entry.duration >= 100) {
          over100.add(entry.interactionId);
        }
        maxMs = Math.max(maxMs, entry.duration);
        worst = keepWorst(worst, entry);
      }
      return isSlow;
    },
    isEmpty: () => ids.size === 0,
    /** The stretch's summary, matched against its slow frames, and a fresh start. */
    take(frameOf: FrameOf): SlowInteractions {
      const count = interactionCount();
      const summary: SlowInteractions = {
        ...(count !== undefined &&
          countFrom !== undefined && { of: Math.max(0, count - countFrom) }),
        maxMs: Math.round(maxMs),
        over100: over100.size,
        slow: ids.size,
        worst: worst.map(({ entry, target }) =>
          describeEntry(entry, target, frameOf),
        ),
      };
      ids = new Set();
      over100 = new Set();
      maxMs = 0;
      worst = [];
      return summary;
    },
  };
}

/** How far apart two entries' ends may be and still be the same frame. */
const SAME_FRAME_MS = 8;

/**
 * The slowest interactions so far, longest first. An interaction's entries
 * that ended in the same frame (a click's pointerup and click) are one
 * reading: from the first of them coming in, through all their handlers, named
 * by the one whose handlers ran longest.
 */
function keepWorst(worst: Kept[], entry: EventEntry): Kept[] {
  // Chromium's entries keep their fields as getters on the prototype, which
  // a spread would not copy.
  let timings: Timings = {
    duration: entry.duration,
    interactionId: entry.interactionId,
    name: entry.name,
    processingEnd: entry.processingEnd,
    processingStart: entry.processingStart,
    startTime: entry.startTime,
  };
  let target: string | undefined;
  const same = worst.find(
    (kept) => kept.entry.interactionId === entry.interactionId,
  );
  if (same) {
    const end = (each: Timings) => each.startTime + each.duration;
    if (Math.abs(end(same.entry) - end(timings)) <= SAME_FRAME_MS) {
      const run = (each: Timings) => each.processingEnd - each.processingStart;
      const longer = run(timings) > run(same.entry) ? timings : same.entry;
      const startTime = Math.min(same.entry.startTime, timings.startTime);
      timings = {
        duration: Math.max(end(same.entry), end(timings)) - startTime,
        interactionId: timings.interactionId,
        name: longer.name,
        processingEnd: Math.max(
          same.entry.processingEnd,
          timings.processingEnd,
        ),
        processingStart: Math.min(
          same.entry.processingStart,
          timings.processingStart,
        ),
        startTime,
      };
      target = longer === same.entry ? same.target : undefined;
    } else if (same.entry.duration >= timings.duration) {
      return worst;
    }
  }
  const others = worst.filter((kept) => kept !== same);
  if (
    others.length >= WORST_INTERACTIONS &&
    (others.at(-1)?.entry.duration ?? 0) >= timings.duration
  ) {
    return worst;
  }
  return [
    ...others,
    { entry: timings, target: target ?? describeTarget(entry.target) },
  ]
    .sort((a, b) => b.entry.duration - a.entry.duration)
    .slice(0, WORST_INTERACTIONS);
}

function budgetOf(entry: EventEntry) {
  return entry.name.startsWith("key") && isTextField(entry.target)
    ? KEY_BUDGET_MS
    : PRESS_BUDGET_MS;
}

function isTextField(node: Node | null) {
  if (!(node instanceof HTMLElement)) {
    return false;
  }
  return (
    node.isContentEditable ||
    node instanceof HTMLTextAreaElement ||
    node instanceof HTMLInputElement
  );
}

function interactionCount(): number | undefined {
  // Chromium's count of the page's interactions, which TypeScript's DOM types leave out.
  const count = (performance as { interactionCount?: unknown })
    .interactionCount;
  return typeof count === "number" ? count : undefined;
}

/**
 * A control by its role (or tag, or `editable`) and the nearest attributes
 * the app's code marks it with: their names, and the value only of those set
 * from a fixed list. A label, a title or a value can be what the person
 * typed or is looking at, so none is read.
 */
export function describeTarget(node: Node | null): string {
  if (!(node instanceof Element)) {
    return "gone";
  }
  const kind =
    node.getAttribute("role") ??
    (node instanceof HTMLElement && node.isContentEditable
      ? "editable"
      : node.tagName.toLowerCase());
  const marks: string[] = [];
  let at: Element | null = node;
  for (let depth = 0; at && depth < DESCRIBE_DEPTH && marks.length === 0;) {
    for (const { name, value } of at.attributes) {
      if (!name.startsWith("data-") || !/^[a-z-]+$/.test(name)) {
        continue;
      }
      marks.push(
        NAMED_BY_VALUE.has(name) && /^[\w-]{1,32}$/.test(value)
          ? `${name}=${value}`
          : name,
      );
    }
    at = at.parentElement;
    depth += 1;
  }
  return [kind, ...marks].join(" ").slice(0, 48);
}

function describeEntry(
  entry: Timings,
  target: string,
  frameOf: FrameOf,
): SlowInteractions["worst"][number] {
  const frame = frameOf(entry);
  return {
    delayMs: Math.round(Math.max(0, entry.processingStart - entry.startTime)),
    ...(frame && { frame }),
    kind: entry.name.slice(0, 24),
    ms: Math.round(entry.duration),
    paintMs: Math.round(
      Math.max(0, entry.startTime + entry.duration - entry.processingEnd),
    ),
    runMs: Math.round(Math.max(0, entry.processingEnd - entry.processingStart)),
    target,
  };
}
