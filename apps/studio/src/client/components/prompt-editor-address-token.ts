import { shownName } from "@instrument-org/shared";
import { isWebPage } from "@/shared/open-target";
import { findPaths } from "@/client/lib/path-text";
import { tidyLink } from "@/client/lib/tidy-link";
import { typedFileName } from "@/shared/typed-path";
import { splitLinks } from "@instrument-org/shared/link-text";

import { TOKEN_MIN_LENGTH } from "./prompt-editor-addresses";
import { siteIcon } from "./prompt-editor-links";
import { glyphOf } from "./prompt-editor-paths";

// An address node as the box shows it: the site's or the file's icon and a
// short label, the whole address or path as its tooltip. The link bar edits
// an address; Backspace takes the token whole.

// On the line's baseline with the words around it. Clipped rather than
// hidden: an inline-block that hides its overflow takes its baseline from
// its bottom edge, which would set its label above the line.
const TOKEN_CLASS_NAME =
  "prompt-address-token inline-block max-w-full overflow-clip text-ellipsis whitespace-nowrap rounded-md bg-muted px-1 align-baseline select-none";

/** The token for an address node's characters. */
export function addressToken(text: string, platform: string): HTMLElement {
  const token = document.createElement("span");
  token.className = TOKEN_CLASS_NAME;
  token.dataset.addressToken = "";
  const [path] = isWebPage(text) ? [] : findPaths(text, platform);
  if (path) {
    // A path short enough to read whole shows whole; a longer one by its name.
    const { shown } = path.path;
    token.dataset.path = "";
    token.title = shown;
    token.append(
      pathIconOf(typedFileName(path.path)),
      shown.length > TOKEN_MIN_LENGTH ? shownName(shown) : shown,
    );
    return token;
  }
  const href =
    splitLinks(text).find((segment) => segment.type === "link")?.href ?? text;
  const tidy = tidyLink(href, text);
  token.title = href;
  token.append(
    siteIcon(href),
    tidy ? (tidy.cut ? `${tidy.shown}…` : tidy.shown) : text,
  );
  return token;
}

function pathIconOf(fileName: string | undefined) {
  const slot = document.createElement("span");
  slot.className = "mr-1 inline-block";
  slot.append(glyphOf(fileName));
  return slot;
}
