/**
 * A Markdown link to a web page in a message's words, its label and address
 * captured. The address may hold one level of parentheses, as Wikipedia's do.
 */
export const MESSAGE_LINK =
  /\[([^[\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/;

/** A stretch of a message's words: a link, with `text` its label, or the words around one. */
export interface MessageStretch {
  href?: string;
  text: string;
}

/** A message's words cut at its links. */
export function messageStretches(text: string): MessageStretch[] {
  const stretches: MessageStretch[] = [];
  let at = 0;
  for (const match of text.matchAll(new RegExp(MESSAGE_LINK, "g"))) {
    if (match.index > at) {
      stretches.push({ text: text.slice(at, match.index) });
    }
    stretches.push({ href: match[2], text: match[1] ?? "" });
    at = match.index + match[0].length;
  }
  if (at < text.length) {
    stretches.push({ text: text.slice(at) });
  }
  return stretches;
}

/** A message's words with each link's address written out, for a place that can't put one behind a word. */
export function withAddressesWrittenOut(text: string): string {
  return messageStretches(text)
    .map(({ href, text: words }) =>
      href === undefined || href === words ? words : `${words} (${href})`,
    )
    .join("");
}
