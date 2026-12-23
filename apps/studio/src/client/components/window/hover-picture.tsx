import { type SharedTooltipLook } from "@/client/components/toolbar-tooltip-surface";

/**
 * A row's picture in the list's shared tooltip: beside the row from its top,
 * sliding from row to row. After the first, the rows reached show theirs at
 * once.
 */
export const GROUP_PICTURE_LOOK: SharedTooltipLook = {
  align: "start",
  className: "rounded-lg shadow-float-lg",
  delay: 450,
  kind: "group",
  side: "right",
};

/**
 * A small picture of a tab or a tab group as it was last up, on the card
 * shown on hovering it. Cut at its foot where it is taller than the card.
 */
export function HoverPicture({ url }: { url: string }) {
  return (
    <img
      alt=""
      className="block max-h-80 w-full object-cover object-top-left"
      // Drawn with the card rather than a frame after it.
      decoding="sync"
      src={url}
    />
  );
}
