/** The tag characters spelling `letters`, as a subdivision flag writes them after its black flag. */
const tagsOf = (letters: string) =>
  letters
    .split("")
    .map((each) => String.fromCodePoint(0xe0000 + (each.codePointAt(0) ?? 0)))
    .join("");

/**
 * The three flags written with tag characters (England, Scotland, Wales):
 * the black flag, the tags of the subdivision's code, and the cancel tag.
 */
const TAG_FLAG = `\\u{1F3F4}(?:${["gbeng", "gbsct", "gbwls"].map(tagsOf).join("|")})\\u{E007F}`;

/**
 * Characters that change nothing a person sees but reach a model: every
 * format character (zero-width spaces and joiners, the marks that turn text
 * around, the byte-order mark, the invisible math operators, the tag block,
 * which spells whole hidden sentences), the variation selectors, which can
 * carry a byte each after any character, and whatever else Unicode says to
 * draw as nothing: the combining grapheme joiner, the Hangul fillers, and the
 * code points it keeps back for more of these.
 */
const UNSEEN = new RegExp(
  `${TAG_FLAG}|[\\p{Cf}\\p{Default_Ignorable_Code_Point}]`,
  "gu",
);

/** Format characters that draw a mark of their own, as the Arabic number signs do. */
const DRAWN =
  /^[\u0600-\u0605\u06DD\u070F\u0890\u0891\u08E2\u{110BD}\u{110CD}]$/u;

/**
 * What an emoji joiner joins: one emoji to the next, after any skin tone or
 * emoji selector. Alternatives, since Node 26's V8 finds no character past
 * U+FFFF with a class before `$` (nodejs/node#68197).
 */
const BEFORE_EMOJI_JOINER =
  /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F)$/u;
const AFTER_EMOJI_JOINER = /^\p{Extended_Pictographic}/u;

/** The scripts whose words are spelled with the zero-width joiner and non-joiner. */
const JOINED_SCRIPTS =
  "Arabic|Syriac|Devanagari|Bengali|Gurmukhi|Gujarati|Oriya|Tamil|Telugu|Kannada|Malayalam|Sinhala|Mongolian|Khmer|Myanmar"
    .split("|")
    .map((script) => `\\p{Script=${script}}`)
    .join("");
const BEFORE_JOINER = new RegExp(`[${JOINED_SCRIPTS}]$`, "u");

/**
 * Text from outside with the characters a person cannot see but a model
 * reads taken out. Emoji keep what they are made with: the joiner between
 * two emoji, one text or emoji selector after a character that can be an
 * emoji (a keycap's digit too), and the tags of the three tag flags. The
 * joiner and non-joiner stay after a letter or mark of a script that
 * spells with them, as Persian and the Indian scripts do.
 */
export function withoutUnseen(text: string): string {
  return text.replaceAll(UNSEEN, (found, at: number) => {
    // A tag flag is the one match longer than a character.
    if (found.length > 2 || DRAWN.test(found)) {
      return found;
    }
    const before = text.slice(Math.max(0, at - 2), at);
    const after = text.slice(at + found.length, at + found.length + 2);
    if (found === "\u200D") {
      const isEmoji =
        BEFORE_EMOJI_JOINER.test(before) && AFTER_EMOJI_JOINER.test(after);
      return isEmoji || isJoined(before) ? found : "";
    }
    if (found === "\u200C") {
      return isJoined(before) ? found : "";
    }
    if (found === "\uFE0E" || found === "\uFE0F") {
      return /\p{Emoji}$/u.test(before) ? found : "";
    }
    return "";
  });
}

const isJoined = (before: string) => BEFORE_JOINER.test(before);
