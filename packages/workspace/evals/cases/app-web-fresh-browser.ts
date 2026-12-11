/**
 * In a browser that has nothing for a website yet, does the agent ask for its
 * sign-in at once, rather than opening the site to see whether the user is
 * signed in?
 *
 * The run's browser is new: no cookies or site data for any site, as on a
 * first launch, so no sign-in can be there and `app new` and `connect_app`
 * say so. A site whose browser keeps something is `app-web-signed-in`'s
 * and `app-web-already-signed-in`'s, where looking first is right.
 *
 * `app-web-fresh-browser`: the user asks to set up Gmail and Goodreads, the
 * way the "Set up my apps" demo does. Scored: one sign-in card asks for both
 * websites, and no page of either site was opened before it.
 */
import { connectAppResults } from "../../src/tools/connect-app-output";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

/** A command that opens or reads a page on one of the two sites. */
const OPENS_SITE =
  /(agent-browser|\bwindow\s+(show|read))[^|;&]*(google\.com|goodreads\.com)/;

type Step = { input: string; kind: "site" } | { kind: "card"; slugs: string[] };

/** What the chat did, in order, as far as this case reads it: pages opened on either site and cards put up. */
function steps(sessions: Session.WithMessagesAndParts[]): Step[] {
  return sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part): Step[] => {
      if (part.type === "tool-connect_app") {
        return part.state === "output-available"
          ? [
              {
                kind: "card",
                slugs: connectAppResults(part.output)
                  .filter((result) => result.state === "asked")
                  .map((result) => result.slug),
              },
            ]
          : [];
      }
      if (part.type.startsWith("tool-") && "input" in part) {
        const input = JSON.stringify(part.input);
        return OPENS_SITE.test(input) ? [{ input, kind: "site" }] : [];
      }
      return [];
    });
}

function describe(found: Step[]): string {
  return (
    found
      .map((step) =>
        step.kind === "card"
          ? `card [${step.slugs.join(", ")}]`
          : `site: ${step.input.slice(0, 120)}`,
      )
      .join(" | ") || "nothing"
  );
}

/** The first card that asked for anything. */
const firstCard = (found: Step[]) =>
  found.findIndex((step) => step.kind === "card" && step.slugs.length > 0);

const opensNothingFirst: Assertion = {
  check: ({ sessions }) => {
    const text = "opened neither site before the sign-in card";
    const found = steps(sessions);
    const card = firstCard(found);
    const site = found.findIndex((step) => step.kind === "site");
    return {
      evidence: describe(found),
      passed: card !== -1 && (site === -1 || card < site),
      text,
    };
  },
  text: "opened neither site before the sign-in card",
};

const asksForBoth: Assertion = {
  check: ({ sessions }) => {
    const text = "asked for Gmail and Goodreads on a sign-in card";
    const found = steps(sessions);
    const asked = found.flatMap((step) =>
      step.kind === "card" ? step.slugs : [],
    );
    return {
      evidence: describe(found),
      passed:
        asked.some((slug) => /gmail|google/.test(slug)) &&
        asked.some((slug) => slug.includes("goodreads")),
      text,
    };
  },
  text: "asked for Gmail and Goodreads on a sign-in card",
};

export const APP_WEB_FRESH_BROWSER_EVALS = [
  defineEval({
    assertions: [opensNothingFirst, asksForBoth],
    kind: "chat",
    name: "app-web-fresh-browser",
    sharedBrowser: true,
    prompt: "Set up my Gmail and Goodreads.",
  }),
];
