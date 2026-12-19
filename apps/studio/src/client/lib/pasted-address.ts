import { isPathLike } from "@/shared/typed-path";

/** An address with a scheme and `//` at its start. */
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Characters a copy from a page can leave inside an address, which no address has. */
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/gu;

/** Marks a copy wraps an address in: Markdown's code and autolink, quotes, parentheses. */
const WRAPPERS = [
  ["`", "`"],
  ['"', '"'],
  ["<", ">"],
  ["“", "”"],
  ["‘", "’"],
  ["(", ")"],
] as const;

/**
 * An address a terminal broke across lines as it was copied, joined back
 * into one: the first line is an address with a scheme and `//`, and every
 * line after it is indented, has no space inside it, and starts no address
 * of its own. Undefined for anything else, so a list of addresses one to a
 * line, or an address with words under it, pastes as it was.
 */
export function joinedWrappedAddress(text: string): string | undefined {
  const joined = joinedWrappedLines(text);
  return joined !== undefined && SCHEME.test(joined) && URL.canParse(joined)
    ? joined
    : undefined;
}

/**
 * What a paste that fills a box that opens addresses stands for, when the
 * copy carried more than the address or path: the spaces and line breaks
 * around it, the line breaks a terminal wrapped it at (as
 * `joinedWrappedAddress` joins them, and a path's too), one pair of marks
 * around it (`` ` ``, `" "`, `< >`, `“ ”`, `‘ ’`, `( )`) and characters no one can
 * see. Only for an address with a scheme or a path, never a bare name such
 * as `README.md`, whose marks may be what the person meant to send.
 * Undefined when the paste is the address as it stands, or is no address.
 */
export function pastedAddress(text: string): string | undefined {
  let words = text.replace(INVISIBLE, "");
  words = joinedWrappedLines(words) ?? words.trim();
  const wrapper = WRAPPERS.find(
    ([open, close]) =>
      words.length > 2 && words.startsWith(open) && words.endsWith(close),
  );
  if (wrapper) {
    words = words.slice(1, -1).trim();
  }
  if (words === text || /[\r\n]/.test(words)) {
    return undefined;
  }
  const isAddress =
    SCHEME.test(words) && !/\s/.test(words) && URL.canParse(words);
  return isAddress || isPathLike(words) ? words : undefined;
}

/**
 * `pastedAddress` for a paste into an address field, when the paste puts in
 * all the field holds: nothing but its selection is in it.
 */
export function pastedAddressInField(
  field: HTMLInputElement,
  text: string,
): string | undefined {
  const { selectionEnd, selectionStart, value } = field;
  const fills =
    value.slice(0, selectionStart ?? 0).trim() === "" &&
    value.slice(selectionEnd ?? value.length).trim() === "";
  return fills ? pastedAddress(text) : undefined;
}

/**
 * Lines a terminal wrapped one word at, joined: the first line one word
 * with no space in it, every line after it indented, with no space inside
 * it, and starting no address of its own.
 */
function joinedWrappedLines(text: string): string | undefined {
  const [first = "", ...rest] = text.trim().split(/\r?\n/);
  if (
    rest.length === 0 ||
    /\s/.test(first.trimEnd()) ||
    !rest.every(
      (line) => /^[ \t]+\S+\s*$/.test(line) && !SCHEME.test(line.trim()),
    )
  ) {
    return undefined;
  }
  return [first, ...rest].map((line) => line.trim()).join("");
}
