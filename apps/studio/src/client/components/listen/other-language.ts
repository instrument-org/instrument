/** Fewer letters than this say little about which language they are in. */
const ENOUGH_LETTERS = 40;

/**
 * The language some text is in, by its English name, where that is plainly
 * not English, the one language Listen has. Undefined where it is, and where
 * nothing is sure: English read aloud is right far more often than not.
 */
export async function otherLanguageOf(
  text: string,
): Promise<string | undefined> {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = letters.filter((letter) => /\p{Script=Latin}/u.test(letter));
  // Its smallest data, which told apart every line in the tests below as
  // well as the larger sets did.
  const { eld } = await import("eld/extrasmall");
  const found = eld.detect(text);
  if (found.language === "" || found.language === "en") {
    return undefined;
  }
  const isPlain =
    latin.length < letters.length / 2 ||
    (found.isReliable() &&
      (letters.length >= ENOUGH_LETTERS ||
        // A short line of English is sometimes surely something else
        // ("Mix flour, butter, sugar."), but never with a letter it lacks.
        latin.some((letter) => !/[a-z]/i.test(letter))));
  return isPlain
    ? new Intl.DisplayNames(["en"], { type: "language" }).of(found.language)
    : undefined;
}
