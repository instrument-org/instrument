import { type SharedTooltipLook } from "@/client/components/toolbar-tooltip-surface";

/** How long the pointer rests on a tab or a tab group before its card shows. */
export const HOVER_CARD_DELAY = 450;

/**
 * A row's picture in the list's shared tooltip: beside the row from its top,
 * sliding from row to row. After the first, the rows reached show theirs at
 * once.
 */
export const GROUP_PICTURE_LOOK: SharedTooltipLook = {
  align: "start",
  className: "rounded-lg shadow-float-lg",
  delay: HOVER_CARD_DELAY,
  kind: "group",
  side: "right",
};

/**
 * A small picture of a tab or a tab group as it was last up, on the card
 * shown on hovering it. Cut from its top left to one shape, whatever the
 * window's was, so the card keeps its size from row to row.
 */
export function HoverPicture({ url }: { url: string }) {
  return (
    <img
      alt=""
      className="block aspect-3/2 w-full object-cover object-top-left"
      // Drawn with the card rather than a frame after it.
      decoding="sync"
      src={url}
    />
  );
}
