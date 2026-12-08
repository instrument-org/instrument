// The one definition of the pasted-text wire form, shared by every side that
// reads or writes it: the composer that folds a long paste into one token, the
// transcript and lists that show it, and the workspace that sends it to the
// model. The composer writes `<pasted_text chars="N">` followed by exactly N
// characters of the paste and `</pasted_text>`. Read by its length rather than
// up to the closing tag, so a paste holding the tag itself still reads whole,
// and no character in it needs escaping.
const OPENING_PATTERN = /<pasted_text chars="(\d+)">/g;
const CLOSING_TAG = "</pasted_text>";

/** A paste at least this long, or of at least `PASTED_TEXT_MIN_LINES` lines, folds into a token. */
export const PASTED_TEXT_MIN_CHARS = 2000;
export const PASTED_TEXT_MIN_LINES = 12;
/**
 * The most a message carries as pasted words, every paste in it together, in
 * UTF-8 bytes: about 5k tokens of English, and within about twice that for any
 * script, where a character count would let CJK text through at three times
 * the tokens. Past it a paste is sent as a file the agent reads, so a long log
 * is not sent again in every later request of the chat.
 */
export const PASTED_TEXT_MAX_BYTES = 20_000;

const encoder = new TextEncoder();

/** The UTF-8 bytes text takes. */
export function utf8ByteLength(text: string) {
  return encoder.encode(text).length;
}

export type PastedTextSegment = { text: string; type: "pasted" | "text" };

/** Whether a paste folds into a token rather than going in as words. */
export function foldsIntoToken(text: string) {
  return (
    text.length >= PASTED_TEXT_MIN_CHARS ||
    lineCount(text) >= PASTED_TEXT_MIN_LINES
  );
}

/** The lines a paste has, not counting the line break it may end on. */
export function lineCount(text: string) {
  return text.replace(/\r?\n$/, "").split("\n").length;
}

/** The wire form of a paste. */
export function pastedTextToken(text: string) {
  return `<pasted_text chars="${text.length}">${text}${CLOSING_TAG}`;
}

/**
 * The text split into its pastes and the words around them, in order. An
 * opening tag whose length runs past the text, or isn't followed by the
 * closing tag, is only characters someone typed.
 */
export function splitPastedText(value: string): PastedTextSegment[] {
  if (!value.includes("<pasted_text")) {
    return value ? [{ text: value, type: "text" }] : [];
  }
  const segments: PastedTextSegment[] = [];
  let typedFrom = 0;
  let searchFrom = 0;
  for (;;) {
    OPENING_PATTERN.lastIndex = searchFrom;
    const match = OPENING_PATTERN.exec(value);
    if (!match) {
      break;
    }
    const start = match.index + match[0].length;
    const end = start + Number(match[1]);
    if (value.startsWith(CLOSING_TAG, end)) {
      if (match.index > typedFrom) {
        segments.push({
          text: value.slice(typedFrom, match.index),
          type: "text",
        });
      }
      segments.push({ text: value.slice(start, end), type: "pasted" });
      typedFrom = end + CLOSING_TAG.length;
      searchFrom = typedFrom;
    } else {
      searchFrom = match.index + 1;
    }
  }
  if (typedFrom < value.length) {
    segments.push({ text: value.slice(typedFrom), type: "text" });
  }
  return segments;
}

/** The characters the text carries as pastes, all of them together. */
export function pastedLength(value: string) {
  return splitPastedText(value)
    .filter((segment) => segment.type === "pasted")
    .reduce((sum, segment) => sum + segment.text.length, 0);
}

/** The words as a person copies them: each paste as its own words. */
export function renderPastedAsText(value: string) {
  return splitPastedText(value)
    .map((segment) => segment.text)
    .join("");
}

const EXCERPT_CHARS = 500;

/**
 * The words a summary is drawn from (a title, a list's line): what was typed
 * around the pastes, or the start of the first paste when nothing was.
 */
export function stripPastedText(value: string) {
  const segments = splitPastedText(value);
  const typed = segments
    .filter((segment) => segment.type === "text")
    .map((segment) => segment.text)
    .join("")
    .replaceAll(/[^\S\n]{2,}/g, " ");
  if (typed.trim()) {
    return typed;
  }
  const first = segments.find((segment) => segment.type === "pasted");
  return first ? first.text.slice(0, EXCERPT_CHARS) : typed;
}
