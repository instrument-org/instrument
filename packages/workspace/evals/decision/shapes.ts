import { decisionBar } from "@instrument-org/shared/decision-bars";
import { createRequire } from "node:module";
import path from "node:path";

import { getAppCatalog } from "../../src/lib/apps/catalog";
import {
  appMeaningRequest,
  pickMeant,
} from "../../src/lib/apps/catalog-by-meaning";
import { type Answer, type Asked, ask, type Question } from "./client";
import appCases from "./corpus/apps.json";
import emojiCases from "./corpus/emoji.json";
import settingsCorpus from "./corpus/settings.json";
import { type DecisionModel } from "./models";

/**
 * What one case adds to its shape's totals: counts summed across cases, and
 * the scores of what should and should not have been offered, pooled for a
 * threshold-free AUC. The product's bars were tuned on one model, and a model
 * that ranks well on a different scale would look worse through them than it
 * is; the AUC says how well it separates regardless of where its scale sits.
 */
export interface Metrics {
  counts: Record<string, number>;
  negatives?: number[];
  positives?: number[];
}

interface ShapeCase {
  label: string;
  run: (model: DecisionModel) => Promise<{ asked: Asked; metrics: Metrics }>;
}

export interface Shape {
  about: string;
  cases: ShapeCase[];
  /** Columns read off the summed counts. */
  columns: {
    header: string;
    value: (counts: Record<string, number>) => string;
  }[];
  name: string;
}

type Body = { questions: Record<string, Question>; state: unknown };

/** A case asked in one decision, the way most shapes are. */
function single(
  label: string,
  request: (model: DecisionModel) => Body,
  score: (
    answers: Record<string, Answer>,
    model: string | undefined,
  ) => Metrics,
): ShapeCase {
  return {
    label,
    run: async (model) => {
      const asked = await ask(model, request(model));
      return { asked, metrics: score(asked.answers, asked.model) };
    },
  };
}

const ratio = (a: string, b: string) => (counts: Record<string, number>) =>
  `${counts[a] ?? 0}/${counts[b] ?? 0}`;
const count = (key: string) => (counts: Record<string, number>) =>
  String(counts[key] ?? 0);

// ---------------------------------------------------------------------------
// Settings search: apps/studio/src/client/components/settings/use-settings-search.ts
// ---------------------------------------------------------------------------

const MEANINGFUL = "meaningful";
const SETTINGS_MEANINGFUL_AT_LEAST = 0.3;
const SETTINGS_FITS_AT_LEAST = { clef: 0.3, clefFlash: 0.2, other: 0.3 };
const MOST_SETTINGS_SHOWN = 8;

function settingsSearchRequest(search: string): Body {
  const questions: Record<string, Question> = {
    [MEANINGFUL]: {
      instructions:
        "Does the search in the state name a setting, feature, or thing someone could look for in an app's settings, rather than random keystrokes or filler?",
      type: "noul",
    },
  };
  settingsCorpus.entries.forEach((entry, index) => {
    questions[String(index)] = {
      instructions: `Is "${entry.title}" (${entry.detail}) on the ${entry.tab} page of the app's settings what the search in the state is looking for?`,
      type: "noul",
    };
  });
  return { questions, state: { search } };
}

function settingsSearch(): Shape {
  const ids = settingsCorpus.entries.map((entry) => entry.id);
  return {
    about: `${settingsCorpus.searches.length} searches over ${ids.length} settings rows, one yes-or-no each`,
    cases: settingsCorpus.searches.map((labeled) =>
      single(
        labeled.query,
        () => settingsSearchRequest(labeled.query),
        (answers, model) => {
          const chance = (index: number) => answers[String(index)]?.noul ?? 0;
          const must = new Set(labeled.must);
          const fine = new Set([...labeled.must, ...labeled.ok]);
          const shown =
            (answers[MEANINGFUL]?.noul ?? 0) < SETTINGS_MEANINGFUL_AT_LEAST
              ? []
              : ids
                  .map((id, index) => ({ chance: chance(index), id }))
                  .filter(
                    ({ chance: c }) =>
                      c >= decisionBar(model, SETTINGS_FITS_AT_LEAST),
                  )
                  .toSorted((a, b) => b.chance - a.chance)
                  .slice(0, MOST_SETTINGS_SHOWN)
                  .map(({ id }) => id);
          return {
            counts: {
              found: shown.filter((id) => must.has(id)).length,
              meant: must.size,
              wrong: shown.filter((id) => !fine.has(id)).length,
            },
            negatives: ids
              .map((id, index) => ({ id, index }))
              .filter(({ id }) => !fine.has(id))
              .map(({ index }) => chance(index)),
            positives: ids
              .map((id, index) => ({ id, index }))
              .filter(({ id }) => must.has(id))
              .map(({ index }) => chance(index)),
          };
        },
      ),
    ),
    columns: [
      { header: "found", value: ratio("found", "meant") },
      { header: "wrong", value: count("wrong") },
    ],
    name: "settings-search",
  };
}

// ---------------------------------------------------------------------------
// App search: searchAppCatalogByMeaning in src/lib/apps/catalog-by-meaning.ts
// ---------------------------------------------------------------------------

function appSearch(): Shape {
  const browsed = getAppCatalog().filter((entry) => entry.tier !== "hidden");
  return {
    about: `"design tool" over ${browsed.length} catalog services, one yes-or-no each`,
    cases: appCases.map((labeled) =>
      single(
        labeled.query,
        () => appMeaningRequest(labeled.query, browsed),
        (answers) => {
          const shown = pickMeant(answers);
          const must = new Set(labeled.must);
          const fine = new Set([...labeled.must, ...labeled.ok]);
          const chance = (slug: string) => answers[slug]?.noul ?? 0;
          return {
            counts: {
              found: shown.filter((slug) => must.has(slug)).length,
              meant: must.size,
              wrong: shown.filter((slug) => !fine.has(slug)).length,
            },
            negatives: browsed
              .map((entry) => entry.slug)
              .filter((slug) => !fine.has(slug))
              .map(chance),
            positives: labeled.must.map(chance),
          };
        },
      ),
    ),
    columns: [
      { header: "found", value: ratio("found", "meant") },
      { header: "wrong", value: count("wrong") },
    ],
    name: "app-search",
  };
}

// ---------------------------------------------------------------------------
// Emoji: apps/studio/src/client/components/window/emoji-suggestions.ts
// ---------------------------------------------------------------------------

interface Emoji {
  group?: number;
  label: string;
  order?: number;
  unicode: string;
}

const EMOJI_CHUNK = 250;
const EMOJI_FLOOR = 0.05;
const EMOJI_SHOWN = 8;
const NONE = "none";

/** The set Studio bundles, filtered and ordered the way `emoji-set.ts` does. */
function loadEmoji(): Emoji[] {
  const studio = createRequire(
    path.resolve(import.meta.dirname, "../../../../apps/studio/package.json"),
  );
  const all = studio("emojibase-data/en/compact.json") as Emoji[];
  return all
    .filter((emoji) => !emoji.label.startsWith("regional indicator"))
    .filter((emoji) => emoji.group !== undefined && emoji.group !== 2)
    .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/**
 * Chunks of 250 as the product asks, or smaller for a model that takes fewer
 * options a question, each with its own `none`.
 */
function emojiQuestions(options: Emoji[], maxOptions: number) {
  const chunk = Math.min(EMOJI_CHUNK, maxOptions - 1);
  const questions: Record<string, Question> = {};
  for (let start = 0; start < options.length; start += chunk) {
    const criteria: Record<string, string> = { [NONE]: "None of these fit" };
    for (const emoji of options.slice(start, start + chunk)) {
      criteria[emoji.unicode] = emoji.label;
    }
    questions[`emoji-${start / chunk}`] = {
      criteria,
      instructions:
        "Which emoji best represents the project named in the state? Pick none if nothing fits.",
      type: "choice",
    };
  }
  return questions;
}

/** The first codepoint, without variation selectors, joiners, skin tones, or gender signs. */
function baseOf(unicode: string): string {
  const stripped = unicode
    .replaceAll(/[\uFE0F\u200D]/gu, "")
    .replaceAll(/[\u{1F3FB}-\u{1F3FF}♀♂]/gu, "");
  const first = stripped.codePointAt(0);
  return first === undefined ? "" : String.fromCodePoint(first);
}

/** Each emoji in a run of them, whole. */
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const eachEmoji = (run: string) =>
  Array.from(segmenter.segment(run), ({ segment }) => segment);

function emojiShape(): Shape {
  const options = loadEmoji();
  return {
    about: `${options.length} emoji as choice options, chunks of 250 (fewer where a model caps options)`,
    cases: emojiCases.map((labeled) =>
      single(
        labeled.text,
        (model) => ({
          questions: emojiQuestions(options, model.maxOptions),
          state: labeled.text,
        }),
        (answers) => {
          const ranked = Object.values(answers)
            .flatMap((answer) => Object.entries(answer.probabilities ?? {}))
            .filter(
              ([unicode, probability]) =>
                unicode !== NONE && probability >= EMOJI_FLOOR,
            )
            .toSorted((a, b) => b[1] - a[1])
            .slice(0, EMOJI_SHOWN)
            .map(([unicode]) => baseOf(unicode));
          const fits = new Set(eachEmoji(labeled.fits).map(baseOf));
          return {
            counts: {
              cases: 1,
              shown: ranked.some((unicode) => fits.has(unicode)) ? 1 : 0,
              top: fits.has(ranked[0] ?? "") ? 1 : 0,
            },
          };
        },
      ),
    ),
    columns: [
      { header: "in top 8", value: ratio("shown", "cases") },
      { header: "first", value: ratio("top", "cases") },
    ],
    name: "emoji",
  };
}

export function allShapes(): Shape[] {
  return [appSearch(), settingsSearch(), emojiShape()];
}
