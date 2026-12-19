import {
  BLOCKED_IMAGE_CHIP_CLASS,
  fileImageNotLoadedReason,
  IMAGE_NOT_LOADED,
  IMAGE_NOT_SHOWN,
  imageSourceHint,
  isWebImageSource,
  OPEN_IMAGE,
} from "@/client/lib/blocked-image";
import { openClickGestures } from "@/client/hooks/use-open-target";
import { type OpenTarget } from "@/shared/open-target";

import { icon } from "./icons";
import { type LinkPlace } from "./links";

/**
 * The editor's stand-in for an image it does not draw, the chip the static
 * renderer shows (`BlockedImage` in `components/markdown.tsx`) as plain DOM:
 * the image's alt text and its source's host. A web source is a button that
 * opens the image as the file's links open a page, with the reason in its
 * tooltip; a failed one says it could not be loaded.
 */
export function blockedImageChip({
  alt,
  failed = false,
  open,
  src,
}: {
  alt: string;
  failed?: boolean;
  /** Opens a page as the file's links do: where the surface opens it, or in a tab of its own. */
  open: (target: OpenTarget, place: LinkPlace) => void;
  src: string;
}): HTMLElement {
  const isWeb = isWebImageSource(src) && !failed;
  const chip: HTMLElement = document.createElement(isWeb ? "button" : "span");
  chip.className = `md-image-chip ${BLOCKED_IMAGE_CHIP_CLASS}${isWeb ? " cursor-pointer text-left hover:bg-muted hover:text-foreground" : ""}`;
  const label = document.createElement("span");
  label.className = "min-w-0 truncate";
  label.textContent = alt.trim() || "Image";
  chip.insertAdjacentHTML("afterbegin", icon("image", 14));
  chip.append(label);
  const hint = imageSourceHint(src);
  if (hint) {
    const host = document.createElement("span");
    host.className = "max-w-48 min-w-0 truncate opacity-60";
    host.textContent = hint;
    chip.append(host);
  }
  if (!isWeb) {
    chip.title = failed ? IMAGE_NOT_LOADED : IMAGE_NOT_SHOWN;
    return chip;
  }
  chip.setAttribute("type", "button");
  chip.title = [
    fileImageNotLoadedReason(src),
    OPEN_IMAGE,
    ...(src.length <= 300 ? [src] : []),
  ].join("\n");
  const target = { kind: "page" as const, url: src };
  const clicks = openClickGestures({
    open: () => {
      open(target, "open");
    },
    openInFront: () => {
      open(target, "inFront");
    },
    openInNewTab: () => {
      open(target, "behind");
    },
  });
  chip.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    clicks.onClick(event);
  });
  chip.addEventListener("auxclick", (event) => {
    event.stopPropagation();
    clicks.onAuxClick(event);
  });
  chip.addEventListener("mousedown", clicks.onMouseDown);
  return chip;
}
