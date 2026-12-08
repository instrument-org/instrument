import {
  BLOCKED_IMAGE_CHIP_CLASS,
  fileImageNotLoadedReason,
  IMAGE_NOT_LOADED,
  IMAGE_NOT_SHOWN,
  imageSourceHint,
  isWebImageSource,
  OPEN_IMAGE_IN_BROWSER,
} from "@/client/lib/blocked-image";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";

import { icon } from "./icons";

/**
 * The editor's stand-in for an image it does not draw, the chip the static
 * renderer shows (`BlockedImage` in `components/markdown.tsx`) as plain DOM:
 * the image's alt text and its source's host. A web source is a button that
 * opens the image in the browser, with the reason in its tooltip; a failed
 * one says it could not be loaded.
 */
export function blockedImageChip({
  alt,
  failed = false,
  src,
}: {
  alt: string;
  failed?: boolean;
  src: string;
}): HTMLElement {
  const isWeb = isWebImageSource(src) && !failed;
  const chip = document.createElement(isWeb ? "button" : "span");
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
  chip.insertAdjacentHTML("beforeend", icon("arrowSquareOut", 14));
  chip.setAttribute("type", "button");
  chip.title = [
    fileImageNotLoadedReason(src),
    OPEN_IMAGE_IN_BROWSER,
    ...(src.length <= 300 ? [src] : []),
  ].join("\n");
  chip.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    rpcClient.utils.openExternalLink
      .call({ url: src })
      .catch((error: unknown) => {
        toast.error("Couldn’t open the link in your browser", { cause: error });
      });
  });
  return chip;
}
