/** How many times the key or sign-in each app uses here has been replaced or taken away since the host started. */
const replacements = new Map<string, number>();

/** Says the key or sign-in an app uses here was just replaced, or is being taken away. */
export function noteSignInReplaced(slug: string): void {
  replacements.set(slug, (replacements.get(slug) ?? 0) + 1);
}

/**
 * Answers, whenever it is asked, whether an app still has the key or sign-in
 * it has now: taken before a test or a call, whose result or refusal is
 * about that one alone, and says nothing of one given since. Tokens a
 * refresh brought are the same sign-in.
 */
export function watchSignIn(slug: string): () => boolean {
  const before = replacements.get(slug);
  return () => replacements.get(slug) === before;
}
