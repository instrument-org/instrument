import { LRUCache } from "lru-cache";

import { type SessionMessage } from "../schemas/session/message";
import { filesNamedIn } from "./parse-files-block";
import { isChatFileHref, chatFilePathFromHref } from "./chat-file-href";
import { linkTargetsIn } from "./link-targets";

/**
 * Every file path the message already puts on screen as something to click.
 *
 * Two ways a reply does that: a ` ```files ` fence, and a Markdown link whose
 * target is a path. Both become affordances; a path merely mentioned in a
 * sentence does not, which is why prose is not counted here.
 *
 * Used to keep the retired `data-fileChanges` grid from drawing a second copy
 * of a file the reply has already shown. Reading the message's own text is the
 * only way to know: the part was written by a watcher that had no idea what the
 * reply said.
 */
// Keyed by the text, since a read of a chat hands out new message objects and
// a chat's digest asks for every reply again each time one record is written.
const cache = new LRUCache<string, ReadonlySet<string>>({
  maxSize: 8 * 1024 * 1024,
  sizeCalculation: (_named, text) => text.length + 1,
});

export function pathsNamedInMessage(
  message: SessionMessage.WithParts,
): ReadonlySet<string> {
  const text = message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");
  const cached = cache.get(text);
  if (cached) {
    return cached;
  }
  const named = collectPaths(text);
  cache.set(text, named);
  return named;
}

function collectPaths(text: string): Set<string> {
  const named = new Set<string>();

  for (const path of filesNamedIn(text)) {
    named.add(path);
  }

  // Only a link: a path sitting in prose is text, and the renderer draws no
  // chip for it. Which targets name a file rather than a web page is
  // `isChatFileHref`'s to say, the same as it is for the renderer.
  // Parsing is what a reply costs here, read for every reply of a chat each
  // time its digest is derived, and text with none of these draws no link.
  const mayLink = ["](", "]:", "<"].some((mark) => text.includes(mark));
  for (const target of mayLink ? linkTargetsIn(text) : []) {
    if (isChatFileHref(target)) {
      named.add(chatFilePathFromHref(target));
    }
  }

  return named;
}
