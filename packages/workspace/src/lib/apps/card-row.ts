/** What a row of a card asks for: an app, or one further thing of an app that is connected. */
export interface CardRowAsk {
  /** The further addresses of its service an app's saved key is asked to go to, each an origin. */
  hosts?: string[] | undefined;
  /** For an X app, the Grok plan its search runs on. */
  plan?: "grok" | undefined;
  slug: string;
}

/**
 * Whether two rows, or a row and what the person did, are about the same
 * thing: an answer about an app's key at one address says nothing of the app
 * itself, nor of its key at another. Kept free of imports, since the window
 * reads it too.
 */
export function isSameRow(one: CardRowAsk, other: CardRowAsk): boolean {
  return (
    one.slug === other.slug &&
    one.plan === other.plan &&
    named(one.hosts) === named(other.hosts)
  );
}

/** The part of a row that says what it asks for, for copying it whole. */
export function rowAsk({ hosts, plan, slug }: CardRowAsk): {
  hosts?: string[];
  plan?: "grok";
  slug: string;
} {
  return { ...(hosts && { hosts }), ...(plan && { plan }), slug };
}

function named(hosts: string[] | undefined): string | undefined {
  return hosts && [...new Set(hosts)].toSorted().join(" ");
}
