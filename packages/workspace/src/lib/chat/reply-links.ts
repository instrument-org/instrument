import { splitMarkdownLinks } from "@instrument-org/shared/link-text";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";

import { type SessionMessage } from "../../schemas/session/message";

/** A web page a reply linked to. */
export interface ReplyLink {
  /** When the reply was written, in ms. */
  at: number;
  /** The words the reply linked it by. */
  name: string;
  url: string;
}

/** The most links kept for a chat, the newest. */
const MOST_LINKS = 200;

/**
 * The web pages a chat's replies linked to by name, each once and the newest
 * first, by the words of the newest reply that linked it. A picture shown in
 * a reply is no link.
 */
export function replyLinks(
  messages: readonly SessionMessage.WithParts[],
): ReplyLink[] {
  const byUrl = new Map<string, ReplyLink>();
  for (const message of messages.toReversed()) {
    if (message.role !== "assistant") {
      continue;
    }
    const at = message.metadata.createdAt.getTime();
    for (const { href: url, name } of message.parts
      .flatMap((part) => (part.type === "text" ? linksIn(part.text) : []))
      .toReversed()) {
      if (!byUrl.has(url)) {
        byUrl.set(url, { at, name, url });
      }
    }
  }
  return [...byUrl.values()].slice(0, MOST_LINKS);
}

function linksIn(text: string): { href: string; name: string }[] {
  const segments = splitMarkdownLinks(text);
  return segments.flatMap((segment, index) => {
    if (segment.type !== "link" || !/^https?:/i.test(segment.href)) {
      return [];
    }
    const before = segments[index - 1];
    const isPicture = before?.type === "text" && before.text.endsWith("!");
    const name = stripMarkdown(segment.label).trim();
    return isPicture || name === "" ? [] : [{ href: segment.href, name }];
  });
}
