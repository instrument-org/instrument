import { cn } from "@/client/lib/utils";
import { type RefObject, useState } from "react";

// A blank the agent left for the person, `[Landlord's name]`. Not a link's
// label or a wiki link, not an index written against a word (`rows[key]`),
// and not a tick box or a footnote's number, which have no word in them.
const BLANK =
  /(?<![\p{L}\p{N}_\])[])\[(?=[^[\]\n]*\p{L}{2})[^[\]\n]{2,80}\](?![\][(])/gu;

/** The blanks in a card on screen that can still be filled, in order. */
function blanksOf(root: Element | null | undefined): HTMLInputElement[] {
  return [
    ...(root?.querySelectorAll<HTMLInputElement>("input[data-blank]") ?? []),
  ];
}

/** How many blanks a message's words have. */
export function blanksIn(...texts: (string | undefined)[]): number {
  return texts.reduce(
    (count, text) => count + (text?.match(BLANK)?.length ?? 0),
    0,
  );
}

/** Text cut at its blanks, each `className`, for `ArrivingWords`. */
export function blankStretches(text: string) {
  return cutAtBlanks(text).map(({ hint, text: words }) =>
    hint === undefined
      ? { text: words }
      : { className: "text-muted-foreground", text: words },
  );
}

function cutAtBlanks(text: string): { hint?: string; text: string }[] {
  const pieces: { hint?: string; text: string }[] = [];
  let from = 0;
  for (const match of text.matchAll(BLANK)) {
    pieces.push(
      { text: text.slice(from, match.index) },
      { hint: match[0].slice(1, -1).trim(), text: match[0] },
    );
    from = match.index + match[0].length;
  }
  pieces.push({ text: text.slice(from) });
  return pieces;
}

/**
 * A message's text with each blank in it a field to type in where it stands,
 * its hint the words in the brackets. What is typed takes the brackets' place
 * once the field is left, and `onFill` gets the whole text with it. Without
 * `onFill` a blank is only muted.
 */
export function WithBlanks({
  onFill,
  text,
}: {
  onFill?: (text: string) => void;
  text: string;
}) {
  const pieces = cutAtBlanks(text);
  return pieces.map((piece, index) => {
    const { hint } = piece;
    if (hint === undefined) {
      return piece.text;
    }
    if (!onFill) {
      return (
        <span className="text-muted-foreground" key={index}>
          {piece.text}
        </span>
      );
    }
    // Filling one leaves the others their fields, and the keyboard in the
    // next: a blank is known by its hint, and one of several alike by how
    // many come after it.
    const after = pieces.slice(index + 1).filter((each) => each.hint === hint);
    return (
      <Blank
        hint={hint}
        key={`${hint}:${String(after.length)}`}
        onFill={(words) => {
          onFill(
            pieces
              .map((each, at) => (at === index ? words : each.text))
              .join(""),
          );
        }}
      />
    );
  });
}

function Blank({
  hint,
  onFill,
}: {
  hint: string;
  onFill: (words: string) => void;
}) {
  return (
    <input
      aria-label={hint}
      className={cn(
        "mx-px field-sizing-content max-w-full rounded border border-dashed border-brand-500/60 bg-brand-500/8 px-1 align-baseline leading-5 text-ellipsis outline-none placeholder:text-foreground/80",
        "focus:border-solid focus:bg-background focus:ring-3 focus:ring-brand-500/15 focus:placeholder:text-muted-foreground",
      )}
      data-blank
      onBlur={(event) => {
        const words = event.currentTarget.value.trim();
        if (words !== "") {
          onFill(words);
        }
      }}
      onKeyDown={(event) => {
        const field = event.currentTarget;
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Escape") {
          event.stopPropagation();
          field.value = "";
          field.blur();
        } else if (event.key === "Enter") {
          event.preventDefault();
          const card = field.closest("[data-message-blanks]");
          const all = blanksOf(card);
          // Out of the last one the card's button is next, ready to press.
          const next =
            all[all.indexOf(field) + 1] ??
            card?.querySelector<HTMLElement>("[data-message-press]");
          if (next) {
            next.focus();
          } else {
            field.blur();
          }
        }
      }}
      placeholder={hint}
      type="text"
    />
  );
}

/**
 * Stops a card's button once while the card has blanks to fill, and puts the
 * keyboard in the first. Pressed again with as many still blank, it goes
 * ahead, since some brackets are meant.
 */
export function useBlankStop(root: RefObject<HTMLElement | null>) {
  const [stoppedAt, setStoppedAt] = useState(0);
  return {
    hasStopped: stoppedAt > 0,
    /** Whether the press stops here. */
    stop: () => {
      const blanks = blanksOf(root.current);
      if (blanks.length === 0 || blanks.length === stoppedAt) {
        return false;
      }
      setStoppedAt(blanks.length);
      blanks[0]?.focus();
      return true;
    },
  };
}
