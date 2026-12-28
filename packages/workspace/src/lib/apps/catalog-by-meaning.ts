import { APP_CATEGORIES } from "@instrument-org/shared/app-directory";
import { cluster } from "radashi";

import { askDecisionModel } from "../decision-model";
import { type AppCatalogEntry, getAppCatalog, isOfferedOn } from "./catalog";

/** Below this chance a service is not offered as what a search meant. */
const MEANT_AT_LEAST = 0.6;
/**
 * How far below the best fit a service may score and still be offered: the
 * scale each model scores on drifts with the query, so what counts as a fit
 * is judged against the best one rather than alone.
 */
const MEANT_WITHIN = 0.2;
/** How many services a search by meaning offers. */
const MEANT_SHOWN = 8;
/**
 * How many services one decision request asks about. The model answered 500
 * questions of this shape and refused 651, and half of what it takes leaves
 * room for longer names and taglines.
 */
const MEANING_ASKED_AT_ONCE = 250;

/**
 * Services a search means without naming them, asked of the decision model:
 * "text my mom" is Apple Messages, "track my runs" Strava, "design tool"
 * Figma and Canva and the whiteboards, none of which the words spell. Each
 * service is asked about on its own, so a search several of them fit offers
 * them all rather than the single likeliest. Best fit first, only those
 * close to it, and nothing when no provider reaches the model or the call
 * fails, so a caller treats it as a bonus over the search by words.
 */
export async function searchAppCatalogByMeaning(
  query: string,
  {
    configs,
    hosted,
    signal,
    activity,
  }: {
    configs: Parameters<typeof askDecisionModel>[0]["configs"];
    hosted: Parameters<typeof askDecisionModel>[0]["hosted"];
    signal?: AbortSignal;
    activity: Parameters<typeof askDecisionModel>[0]["activity"];
  },
): Promise<AppCatalogEntry[]> {
  const browsed = getAppCatalog().filter(
    (entry) => entry.tier !== "hidden" && isOfferedOn(entry),
  );
  const bySlug = new Map(browsed.map((entry) => [entry.slug, entry]));
  // One request for the whole directory is refused, and a refusal leaves the
  // decision model alone for a minute, so the directory is asked about in
  // parts, at once. A part that fails costs its services, not the search.
  const asked = await Promise.allSettled(
    cluster(browsed, MEANING_ASKED_AT_ONCE).map((part) =>
      askDecisionModel({
        body: appMeaningRequest(query, part),
        configs,
        hosted,
        signal,
        activity,
      }),
    ),
  );
  const answers: Record<string, { noul?: number }> = {};
  for (const each of asked) {
    if (each.status === "fulfilled") {
      Object.assign(answers, each.value?.response.answers);
    }
  }
  return pickMeant(answers).flatMap((slug) => {
    const entry = bySlug.get(slug);
    return entry ? [entry] : [];
  });
}

/** The decision request a search by meaning makes: one yes-or-no per service, keyed by slug. */
export function appMeaningRequest(query: string, entries: AppCatalogEntry[]) {
  return {
    questions: Object.fromEntries(
      entries.map((entry) => [
        entry.slug,
        {
          criteria: {
            false: "It does not fit what they typed",
            true: "It is a service the person could be looking for, by name or by what it does",
          },
          // The tagline and category, not the longer description: in
          // trials the description's detail pulled scores toward
          // incidental words and away from what the service is.
          instructions: `Would ${describeForMeaning(entry)} be a useful result for what the person typed into an app directory's search box?`,
          type: "noul" as const,
        },
      ]),
    ),
    state: { query },
  };
}

/** The slugs a search by meaning offers, best fit first and only those close to it. */
export function pickMeant(
  answers: Record<string, { noul?: number }>,
): string[] {
  const fits = Object.entries(answers)
    .flatMap(([slug, answer]) =>
      answer.noul === undefined ? [] : [{ chance: answer.noul, slug }],
    )
    .sort((a, b) => b.chance - a.chance);
  const best = fits[0]?.chance ?? 0;
  return fits
    .filter(
      ({ chance }) => chance >= MEANT_AT_LEAST && chance >= best - MEANT_WITHIN,
    )
    .slice(0, MEANT_SHOWN)
    .map(({ slug }) => slug);
}

/** A service as the decision model weighs it: name, category, what it is for, and what else it is called. */
function describeForMeaning(entry: AppCatalogEntry): string {
  const category =
    APP_CATEGORIES.find(({ id }) => id === entry.category)?.label ??
    entry.category;
  const aliases = entry.aliases?.length
    ? ` Also called ${entry.aliases.join(", ")}.`
    : "";
  return `${entry.name} (${category}): ${entry.tagline}${aliases}`;
}
