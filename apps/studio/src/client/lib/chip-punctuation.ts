// A chip (a link, a path, an app) starts and ends a word as far as the browser
// is concerned, so a line can break between it and a bracket or comma that
// touches it. The message box and the sent message both keep the punctuation
// on the chip's line, and both take it from here.

const OPENING = /[([{<"'“‘«¿¡]{1,3}$/u;
const CLOSING = /^[)\]}>"'”’»,.;:!?]{1,3}/u;

/** The punctuation at the end of words that belongs to a chip right after them. */
export const openingPunctuation = (words: string) =>
  OPENING.exec(words)?.[0] ?? "";

/** The punctuation at the start of words that belongs to a chip right before them. */
export const closingPunctuation = (words: string) =>
  CLOSING.exec(words)?.[0] ?? "";

/** How wide a chip can be on a line it shares with that much punctuation. */
export const widthBesidePunctuation = (characters: number) =>
  `calc(100% - ${(Math.max(characters, 1) * 0.6).toFixed(1)}em)`;
