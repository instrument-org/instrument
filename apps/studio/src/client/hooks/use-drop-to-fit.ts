import { type RefObject, useLayoutEffect } from "react";

/**
 * Drops a row's details a group at a time, in the order given, until what is
 * left fits. `row` is a flex row, `slot` the child of it that takes up the
 * room left over, and `content` the max-content box of details inside `slot`;
 * `dropOrder` holds selectors, matched within `row`, for the group that goes
 * first, second, and so on, and a group can sit outside `slot` (a button's
 * label).
 *
 * A dropped element stays laid out at its own width, unseen and out of the
 * flow, so one reading gives the width every outcome needs, and a resize
 * settles on one without trying each in turn. It is set against its nearest
 * positioned ancestor, which should be `slot`, or `row` for a group outside it.
 */
export function useDropToFit({
  content,
  dropOrder,
  row,
  slot,
}: {
  content: RefObject<HTMLElement | null>;
  dropOrder: readonly string[];
  row: RefObject<HTMLElement | null>;
  slot: RefObject<HTMLElement | null>;
}) {
  useLayoutEffect(() => {
    const rowElement = row.current;
    const slotElement = slot.current;
    const contentElement = content.current;
    if (!rowElement || !slotElement || !contentElement) {
      return;
    }

    const fit = () => {
      // Read afresh: a child component can render a group in later, as Undo
      // does once it learns the reply changed files.
      const groups = dropOrder.map((selector) => [
        ...rowElement.querySelectorAll<HTMLElement>(selector),
      ]);
      // Rects are on-screen px and styles layout px, which part under the
      // app's zoom; everything below is on-screen.
      const rowWidth = rowElement.getBoundingClientRect().width;
      const scale = rowElement.offsetWidth
        ? rowWidth / rowElement.offsetWidth
        : 1;
      const widths = groups.map((group) =>
        group.reduce((sum, element) => sum + widthInFlow(element, scale), 0),
      );
      // The room left with nothing dropped. The slot's own width can't say,
      // since it stops at nought and lets the row overflow past it.
      const children = [...rowElement.children].filter(takesRoom);
      let room =
        rowWidth -
        columnGap(rowElement) * scale * (children.length - 1) -
        children.reduce(
          (sum, child) =>
            sum +
            (child === slotElement
              ? contentElement.getBoundingClientRect().width
              : outerWidth(child, scale)),
          0,
        ) -
        groups.reduce(
          (sum, group, index) =>
            group.some((element) => element.hasAttribute(DROPPED))
              ? sum + (widths[index] ?? 0)
              : sum,
          0,
        );
      let dropping = 0;
      // Half a pixel for widths that round apart.
      while (dropping < groups.length && room < -0.5) {
        room += widths[dropping] ?? 0;
        dropping += 1;
      }
      groups.forEach((group, index) => {
        for (const element of group) {
          setDropped(element, index < dropping);
        }
      });
    };

    fit();
    // The row for its width, and its contents for theirs: a time that ticks
    // over to a longer string, or a class that sets a detail wider, changes
    // what fits with the row the same size. These watches, not a render, are
    // what fit again, so a footer that renders measures nothing. Neither sees
    // what a fit changes (a data attribute and inline style), so a fit never
    // sets off another.
    const resizes = new ResizeObserver(fit);
    resizes.observe(rowElement);
    const mutations = new MutationObserver(fit);
    mutations.observe(rowElement, {
      attributeFilter: ["class"],
      characterData: true,
      childList: true,
      subtree: true,
    });
    // And a font that finishes loading, which sets the same text at a new
    // width with no change to the DOM or the row: a first fit made in the
    // fallback font would otherwise stand. jsdom has no font set.
    const fonts = "fonts" in document ? document.fonts : undefined;
    fonts?.addEventListener("loadingdone", fit);
    return () => {
      resizes.disconnect();
      mutations.disconnect();
      fonts?.removeEventListener("loadingdone", fit);
    };
  }, [content, dropOrder, row, slot]);
}

const DROPPED = "data-dropped";

function setDropped(element: HTMLElement, dropped: boolean) {
  if (element.hasAttribute(DROPPED) === dropped) {
    return;
  }
  element.toggleAttribute(DROPPED, dropped);
  element.style.position = dropped ? "absolute" : "";
  // Its right edge on the positioned ancestor's, so the unseen box reaches
  // back over the row, never past its end where it could widen a scroller.
  element.style.right = dropped ? "0" : "";
  element.style.visibility = dropped ? "hidden" : "";
  element.style.width = dropped ? "max-content" : "";
}

/** Whether a row's child takes room in it: a dropped one, or a popover's anchor, is out of the flow. */
function takesRoom(child: Element) {
  return !["absolute", "fixed"].includes(getComputedStyle(child).position);
}

function columnGap(element: Element) {
  return Number.parseFloat(getComputedStyle(element).columnGap) || 0;
}

/** The room a flex item takes, its margins (negative ones too) included. */
function outerWidth(element: Element, scale: number) {
  const style = getComputedStyle(element);
  return (
    element.getBoundingClientRect().width +
    ((Number.parseFloat(style.marginLeft) || 0) +
      (Number.parseFloat(style.marginRight) || 0)) *
      scale
  );
}

/** An element's width plus the flex gap beside it, which goes with it. */
function widthInFlow(element: HTMLElement, scale: number) {
  const parent = element.parentElement;
  return (
    element.getBoundingClientRect().width +
    (parent && parent.childElementCount > 1 ? columnGap(parent) * scale : 0)
  );
}
