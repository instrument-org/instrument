import {
  cssZoomOf,
  fitMiddle,
  fontOf,
  layoutWidth,
  type TextFont,
} from "@/client/lib/middle-truncate";
import { cn } from "@/client/lib/utils";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** What the page measured of one part at its natural size. */
type PartSize = {
  /** The gap between its mark and its name. */
  gap: number;
  /** The part with its mark alone. */
  markOnly: number;
  /** Its name. */
  name: number;
};

/** How a part is shown: its name at a width, whole, or folded to its mark. */
type PartFit =
  | { kind: "folded" }
  | { kind: "whole" }
  | { kind: "cut"; width: number };

/**
 * The widths the names get when `free` pixels are shared between them: the
 * longest give up letters first, each down to its floor, and `undefined`
 * when the floors alone take more than `free`.
 */
function shareWidths(
  names: number[],
  floors: number[],
  free: number,
): number[] | undefined {
  const sum = (widths: number[]) =>
    widths.reduce((total, one) => total + one, 0);
  if (sum(names) <= free) {
    return names;
  }
  const at = (cap: number) =>
    names.map((name, index) =>
      Math.min(name, Math.max(cap, floors[index] ?? 0)),
    );
  if (sum(at(0)) > free) {
    return undefined;
  }
  let low = 0;
  let high = Math.max(...names);
  for (let step = 0; step < 24; step += 1) {
    const cap = (low + high) / 2;
    if (sum(at(cap)) <= free) {
      low = cap;
    } else {
      high = cap;
    }
  }
  return at(low);
}

/** What a trail's parts are measured with, beyond each part's own size. */
type TrailMeasure = {
  /** The width of the ··· a run of folded parts with no mark shows, or none, when such a part never folds. */
  ellipsis?: number | undefined;
  hasMark: boolean[];
  separator: number;
};

/** The width a part's name is shown at. */
function shownWidth(fit: PartFit, size: PartSize) {
  if (fit.kind === "whole") {
    return size.name;
  }
  return fit.kind === "cut" ? fit.width : 0;
}

/**
 * Whether the part at `index` is folded with no mark of its own, and so is
 * drawn as part of a ··· rather than as itself.
 */
function foldsAway(fits: PartFit[], hasMark: boolean[], index: number) {
  return fits[index]?.kind === "folded" && hasMark[index] !== true;
}

/**
 * The width the parts take shown as `fits` say, the separators between them
 * included: a folded part is its mark, and each run of folded parts with no
 * mark one ··· between two separators.
 */
function trailWidth(
  sizes: PartSize[],
  fits: PartFit[],
  { ellipsis = 0, hasMark, separator }: TrailMeasure,
) {
  return sizes.reduce((total, size, index) => {
    const before = index > 0 ? separator : 0;
    const fit = fits[index] ?? { kind: "whole" };
    if (foldsAway(fits, hasMark, index)) {
      return index > 0 && foldsAway(fits, hasMark, index - 1)
        ? total
        : total + before + ellipsis;
    }
    return (
      total +
      before +
      size.markOnly +
      (fit.kind === "folded" ? 0 : size.gap + shownWidth(fit, size))
    );
  }, 0);
}

/**
 * How each part is shown in `width` pixels, the way the Finder's path bar
 * gives way: whole folders fold one at a time, from the one after the first
 * toward the file, then the first; then the parent is cut, down to
 * `parentFloor`, and folds; and last of all the last name is cut. A part
 * that can fold is never cut before it folds, other than the parent, so the
 * trail never shows a row of stubs. A part folds to its mark, and with no
 * mark into a ··· it shares with the folded parts beside it, or, with no
 * `ellipsis` to measure that by, never folds and is cut instead.
 */
export function fitTrail(
  sizes: PartSize[],
  {
    ellipsis,
    floor,
    hasMark,
    parentFloor,
    reserve,
    separator,
    width,
  }: TrailMeasure & {
    /** The narrowest a name is cut to before its part folds. */
    floor: number;
    /** The narrowest the parent's name is cut to before it folds. */
    parentFloor: number;
    reserve: number;
    width: number;
  },
): PartFit[] {
  const count = sizes.length;
  const last = count - 1;
  const parent = last - 1;
  const room = width - reserve;
  const measure = { ellipsis, hasMark, separator };
  const folds = (index: number) =>
    hasMark[index] === true || ellipsis !== undefined;
  const nameless: PartFit = { kind: "cut", width: 0 };
  const lastName = sizes[last]?.name ?? 0;
  /**
   * The fit with the parts in `folded` folded and the last name whole, the
   * parts `floorOf` gives a floor to sharing what room is left, longest
   * first, and every other part whole; `undefined` when it does not fit.
   */
  const fitWith = (
    folded: Set<number>,
    floorOf: (index: number) => number | undefined,
  ): PartFit[] | undefined => {
    // Everything but the names: marks, gaps, separators and the ···.
    const fixed = trailWidth(
      sizes,
      sizes.map((_, index) =>
        folded.has(index) ? { kind: "folded" } : nameless,
      ),
      measure,
    );
    const open = sizes
      .map((size, index) => ({ floor: floorOf(index), index, size }))
      .filter(({ index }) => index !== last && !folded.has(index));
    const whole = open
      .filter((part) => part.floor === undefined)
      .reduce((total, { size }) => total + size.name, 0);
    const shrinking = open.filter((part) => part.floor !== undefined);
    const shared = shareWidths(
      shrinking.map(({ size }) => size.name),
      shrinking.map((part) => Math.min(part.size.name, part.floor ?? 0)),
      room - fixed - whole - lastName,
    );
    if (!shared) {
      return undefined;
    }
    const fits: PartFit[] = sizes.map((_, index) =>
      folded.has(index) ? { kind: "folded" } : { kind: "whole" },
    );
    shrinking.forEach(({ index, size }, at) => {
      const given = shared[at] ?? size.name;
      if (given < size.name) {
        fits[index] = { kind: "cut", width: given };
      }
    });
    return fits;
  };
  // A part that cannot fold is cut, down to the floor, whenever room runs short.
  const unfoldingCut = (index: number) => (folds(index) ? undefined : floor);
  const order = [
    ...Array.from({ length: Math.max(0, parent - 1) }, (_, at) => at + 1),
    ...(parent > 0 ? [0] : []),
  ].filter(folds);
  const folded = new Set<number>();
  const stages = [new Set(folded)];
  for (const index of order) {
    folded.add(index);
    stages.push(new Set(folded));
  }
  for (const stage of stages) {
    const fits = fitWith(stage, unfoldingCut);
    if (fits) {
      return fits;
    }
  }
  if (parent >= 0) {
    const parentCut = fitWith(folded, (index) =>
      index === parent && folds(index) ? parentFloor : unfoldingCut(index),
    );
    if (parentCut) {
      return parentCut;
    }
    if (folds(parent)) {
      folded.add(parent);
      const fits = fitWith(folded, unfoldingCut);
      if (fits) {
        return fits;
      }
    }
  }
  // Everything that folds has folded: the last name takes what is left.
  const others = trailWidth(
    sizes,
    sizes.map((size, index): PartFit => {
      if (index === last) {
        return nameless;
      }
      return folded.has(index)
        ? { kind: "folded" }
        : { kind: "cut", width: Math.min(size.name, floor) };
    }),
    measure,
  );
  const lastSize = sizes[last];
  return sizes.map((size, index) => {
    if (index === last && lastSize) {
      const given = Math.max(Math.min(lastSize.name, floor), room - others);
      return given < lastSize.name
        ? { kind: "cut", width: given }
        : { kind: "whole" };
    }
    if (folded.has(index)) {
      return { kind: "folded" };
    }
    return size.name > floor
      ? { kind: "cut", width: floor }
      : { kind: "whole" };
  });
}

/**
 * How each part is shown while the ones in `pointed` show their whole names:
 * the last name gives up the room they grow by, down to the floor, so the
 * trail's end stays in its box. The parts before it keep their widths, so
 * nothing moves under the pointer.
 */
function fitPointed(
  fits: PartFit[],
  sizes: PartSize[],
  pointed: Set<number>,
  {
    floor,
    reserve,
    width,
    ...measure
  }: TrailMeasure & { floor: number; reserve: number; width: number },
): PartFit[] {
  const last = sizes.length - 1;
  const lastSize = sizes[last];
  const lastFit = fits[last];
  if (pointed.size === 0 || pointed.has(last) || !lastSize || !lastFit) {
    return fits;
  }
  const used = reserve + trailWidth(sizes, fits, measure);
  const grows =
    reserve +
    trailWidth(
      sizes,
      fits.map((fit, index) => (pointed.has(index) ? { kind: "whole" } : fit)),
      measure,
    ) -
    used;
  const lastWidth = shownWidth(lastFit, lastSize);
  const given = Math.max(
    Math.min(lastSize.name, floor),
    lastWidth - (used + grows - width),
  );
  return given < lastWidth
    ? fits.map((fit, index) =>
        index === last ? { kind: "cut", width: given } : fit,
      )
    : fits;
}

/** What a run of folded parts with no mark shows in their place. */
const ELLIPSIS = "···";

/**
 * A trail of names on one line, a path or the parts of a place, that gives
 * way the way a folder window's path bar does as its box narrows
 * (`fitTrail`): whole folders fold one at a time from the first's side
 * toward the last, then the first; then the one before the last is cut in
 * its middle and folds; and last of all the last name is cut.
 * A part with a mark folds to it, so the marks still count the folders; with
 * `foldsUnmarked`, the parts with none fold together into one ···. Pointing
 * at a part shows its whole name in place, growing out of its mark or its
 * cut, and pointing at a ··· shows the names it stands for until the pointer
 * leaves the trail; the last name gives up the room they take.
 *
 * Each part is its mark (`mark`, which may be none) and its name, wrapped by
 * `part` in whatever it is pressed as, with the separator before it when it
 * is not the first. The parts are measured off a copy drawn out of sight, so
 * `labelClassName` is a part's padding for that measure, `nameClassName` a
 * name's own type, and `reserve` is room the trail takes beyond its parts.
 * With `spare`, the trail is as wide as what it shows, and the room a fold
 * leaves goes to that box beside it.
 */
export function FoldingTrail({
  className,
  cutsAtEnd,
  foldsUnmarked = false,
  labelClassName,
  labels,
  mark,
  nameClassName,
  onShortChange,
  part,
  reserve = 0,
  separator,
  spare,
}: {
  className?: string;
  /** Whether a part's name, once cut, ends in an ellipsis rather than losing its middle: a title, which reads from its start. */
  cutsAtEnd?: (index: number) => boolean;
  /** Whether parts with no mark fold too, each run of them into one ···; otherwise they never fold. */
  foldsUnmarked?: boolean;
  /** Each part's padding, measured with its mark and name. */
  labelClassName?: string;
  labels: string[];
  /** The mark a part shows before its name, and folds to. */
  mark: (index: number) => ReactNode;
  /** A part's name's own type, such as its weight, measured with it. */
  nameClassName?: (index: number) => string | undefined;
  /** Told whether any part is cut or folded, each time that changes. */
  onShortChange?: (isShort: boolean) => void;
  /** The part at an index, keyed, given its mark and name, with the separator before it when it is not the first. */
  part: (index: number, content: ReactNode) => ReactNode;
  /** Pixels the trail takes beyond its parts. */
  reserve?: number;
  separator: ReactNode;
  /** A box beside the trail that takes the room the trail leaves (a row's spacer), counted as room the trail may take. */
  spare?: HTMLElement | null;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const natural = useRef<HTMLSpanElement>(null);
  const trail = labels.join("/");
  const [fits, setFits] = useState<{
    /** The font each part's name is drawn in, for cutting it to a width. */
    fonts?: TextFont[];
    /** What `fitPointed` needs to make room for a pointed part. */
    measured?: {
      ellipsis: number | undefined;
      floor: number;
      hasMark: boolean[];
      parentFloor: number;
      separator: number;
      sizes: PartSize[];
      width: number;
    };
    parts: PartFit[];
    total?: number;
    trail: string;
  }>({
    parts: [],
    trail,
  });
  const [pointedAt, setPointedAt] = useState<number | null>(null);
  // The first part of the ··· the pointer opened, which stays open until the
  // pointer leaves the trail, so the parts after it never slide under it.
  const [openRun, setOpenRun] = useState<number | null>(null);
  // The part whose growing or shrinking animates; a box being resized
  // follows the pointer at once.
  const [moving, setMoving] = useState<number[]>([]);
  useLayoutEffect(() => {
    const element = box.current;
    const copy = natural.current;
    if (!element || !copy) {
      return;
    }
    const fontSize =
      Number.parseFloat(getComputedStyle(element).fontSize) || 13;
    // Measured again on every fit: a part's mark can arrive after its name
    // does, which changes the copy's size and so fits the trail again.
    const fit = () => {
      const crumbs = [...copy.querySelectorAll<HTMLElement>("[data-crumb]")];
      const sizes = crumbs.map((crumb): PartSize => {
        const markOf = crumb.querySelector<HTMLElement>("[data-crumb-mark]");
        const name = crumb.querySelector<HTMLElement>("[data-crumb-name]");
        const nameWidth = name ? layoutWidth(name) : 0;
        const gap =
          markOf && name
            ? (name.getBoundingClientRect().left -
                markOf.getBoundingClientRect().right) /
              cssZoomOf(name)
            : 0;
        return {
          gap,
          markOnly: layoutWidth(crumb) - nameWidth - gap,
          name: nameWidth,
        };
      });
      const hasMark = crumbs.map(
        (crumb) => crumb.querySelector("[data-crumb-mark]") !== null,
      );
      const separatorOf = copy.querySelector<HTMLElement>("[data-separator]");
      const separatorWidth = separatorOf ? layoutWidth(separatorOf) : 0;
      const ellipsisOf = copy.querySelector<HTMLElement>("[data-ellipsis]");
      const measured = {
        ellipsis: ellipsisOf ? layoutWidth(ellipsisOf) : undefined,
        // About four letters and the ellipsis: shorter than that, a cut
        // name says less than the folder's mark does.
        floor: fontSize * 4,
        // About a dozen letters: the parent is cut only while it still
        // reads as the name of its folder.
        parentFloor: fontSize * 6,
        hasMark,
        separator: separatorWidth,
        sizes,
        width: layoutWidth(element) + (spare ? layoutWidth(spare) : 0),
      };
      setFits({
        fonts: crumbs.map((crumb) =>
          fontOf(crumb.querySelector("[data-crumb-name]") ?? element),
        ),
        measured,
        parts: fitTrail(sizes, { ...measured, reserve }),
        // The copy draws one separator and the ···, and the trail a
        // separator between each two parts.
        total:
          layoutWidth(copy) -
          (measured.ellipsis ?? 0) +
          separatorWidth * (crumbs.length - 2) +
          reserve,
        trail,
      });
    };
    fit();
    const observer = new ResizeObserver(() => {
      setMoving([]);
      fit();
    });
    observer.observe(element);
    observer.observe(copy);
    if (spare) {
      observer.observe(spare);
    }
    return () => {
      observer.disconnect();
    };
  }, [foldsUnmarked, reserve, spare, trail]);
  const current = fits.trail === trail ? fits : undefined;
  // Past the point where even the marks fit, the head of the trail goes
  // off its start, so where you are stays in view. Not while a part is
  // pointed at: the trail moving would put another part under the pointer.
  useLayoutEffect(() => {
    const element = box.current;
    if (element && pointedAt === null) {
      element.scrollLeft = element.scrollWidth - element.clientWidth;
    }
  }, [fits, pointedAt]);
  const isShort = (fits.trail === trail ? fits.parts : []).some(
    (fit) => fit.kind !== "whole",
  );
  const tellShort = useEffectEvent((short: boolean) => {
    onShortChange?.(short);
  });
  useEffect(() => {
    tellShort(isShort);
  }, [isShort]);
  const marks = labels.map((_, index) => mark(index));
  const hasMarks = marks.map((one) => one !== null && one !== undefined);
  const unpointed = current?.parts ?? [];
  const isAway = (index: number) => foldsAway(unpointed, hasMarks, index);
  // The first part of the run of parts folded into the same ··· as this one.
  const runStart = (index: number) => {
    let start = index;
    while (start > 0 && isAway(start - 1)) {
      start -= 1;
    }
    return start;
  };
  const point = (index: number | null) => {
    setMoving(
      [pointedAt, index, labels.length - 1].filter(
        (one): one is number => one !== null,
      ),
    );
    setPointedAt(index);
    if (index === null) {
      setOpenRun(null);
    } else if (isAway(index)) {
      setOpenRun(runStart(index));
    }
  };
  // The parts shown whole for the pointer: the one it is on, and every part
  // of a ··· it opened.
  const pointed = new Set(
    labels
      .map((_, index) => index)
      .filter(
        (index) =>
          index === pointedAt ||
          (openRun !== null && isAway(index) && runStart(index) === openRun),
      ),
  );
  const parts =
    current?.measured && pointed.size > 0
      ? fitPointed(current.parts, current.measured.sizes, pointed, {
          ...current.measured,
          reserve,
        })
      : current?.parts;
  // Beside a spare box, no wider than what is shown, a pixel over so a cut
  // name's rounding never clips it.
  const widthShown =
    spare && current?.measured && parts
      ? reserve +
        trailWidth(current.measured.sizes, parts, current.measured) +
        1
      : undefined;
  return (
    <span
      className={cn(
        "relative flex min-w-0 items-center overflow-hidden [interpolate-size:allow-keywords]",
        className,
      )}
      onPointerLeave={() => {
        point(null);
      }}
      ref={box}
      // As wide as the whole trail when there is room for it, and never
      // wider than what it is given, so what it shows never sizes it: a box
      // as wide as what it holds is as wide as the whole trail too.
      style={
        current?.total === undefined
          ? undefined
          : {
              flexBasis: current.total,
              maxWidth: widthShown,
              width: current.total,
            }
      }
    >
      {labels.map((label, index) => {
        const isPointed = pointed.has(index);
        if (isAway(index) && !isPointed) {
          if (runStart(index) !== index) {
            return null;
          }
          const folded = labels.filter(
            (_, at) => at >= index && isAway(at) && runStart(at) === index,
          );
          return (
            <span
              className="flex min-w-0 shrink-0 items-center"
              key={`${String(index)}:${ELLIPSIS}`}
              onPointerEnter={() => {
                point(index);
              }}
            >
              {index > 0 ? separator : null}
              <span
                aria-hidden
                className={cn(
                  "flex items-center whitespace-pre text-muted-foreground",
                  labelClassName,
                )}
              >
                {ELLIPSIS}
              </span>
              <span className="sr-only">{folded.join(" › ")}</span>
            </span>
          );
        }
        const fit = parts?.[index] ?? { kind: "whole" };
        const isEndCut = fit.kind === "cut" && cutsAtEnd?.(index) === true;
        const font = current?.fonts?.[index];
        const shown =
          isPointed || fit.kind === "whole" || isEndCut
            ? label
            : fit.kind === "folded" || !font
              ? ""
              : fitMiddle(label, fit.width - 0.5, font);
        const markOf = marks[index];
        const content = (
          <>
            {markOf}
            <span
              aria-hidden={shown === label ? undefined : true}
              className={cn(
                "overflow-hidden whitespace-pre",
                nameClassName?.(index),
                isEndCut && !isPointed && "text-ellipsis",
                hasMarks[index] && "ml-1",
                !isPointed && fit.kind === "folded" && "ml-0",
                moving.includes(index) &&
                  "transition-[width,margin] duration-200 ease-out",
              )}
              style={
                isPointed || fit.kind === "whole"
                  ? { width: "auto" }
                  : { width: fit.kind === "folded" ? 0 : fit.width }
              }
            >
              {shown}
            </span>
            {shown === label ? null : <span className="sr-only">{label}</span>}
          </>
        );
        return (
          <span
            className="flex min-w-0 shrink-0 items-center"
            key={`${String(index)}:${label}`}
            onPointerEnter={() => {
              point(index);
            }}
          >
            {index > 0 ? separator : null}
            {part(index, content)}
          </span>
        );
      })}
      {/* The whole trail at its natural width, out of sight, for the parts
          to be measured against. Held in a box of no size, so the trail
          never scrolls onto it. */}
      <span
        aria-hidden
        className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden"
      >
        <span className="flex w-max items-center" ref={natural}>
          {labels.map((label, index) => {
            const markOf = marks[index];
            const hasMark = hasMarks[index] === true;
            return (
              <span
                className={cn("flex items-center", labelClassName)}
                data-crumb=""
                key={`${String(index)}:${label}`}
              >
                {hasMark ? (
                  <span className="flex shrink-0" data-crumb-mark="">
                    {markOf}
                  </span>
                ) : null}
                <span
                  className={cn(
                    "whitespace-pre",
                    nameClassName?.(index),
                    hasMark && "ml-1",
                  )}
                  data-crumb-name=""
                >
                  {label}
                </span>
              </span>
            );
          })}
          <span className="flex" data-separator="">
            {separator}
          </span>
          {foldsUnmarked ? (
            <span
              className={cn("flex items-center whitespace-pre", labelClassName)}
              data-ellipsis=""
            >
              {ELLIPSIS}
            </span>
          ) : null}
        </span>
      </span>
    </span>
  );
}
