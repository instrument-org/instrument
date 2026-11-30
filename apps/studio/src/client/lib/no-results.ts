/**
 * The line any list searched down to nothing shows, whatever it lists: the
 * words searched for, or no words where the list has none to show.
 */
export function noResultsFor(words: string) {
  const searched = words.trim();
  return searched === "" ? "No results" : `No results for “${searched}”`;
}
