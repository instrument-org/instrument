/**
 * When a request names a website the directory lists, and the chat's context
 * names no websites (it says only how many there are), does the agent look
 * the site up and set it up from its row?
 *
 * `app-website-from-directory`: no apps are set up and the person asks about
 * their Costco order. Scored: the chat reached Costco's row, by asking the
 * directory for it or by setting up the app the row names, and any app it
 * set up is the row's own (its id, on Costco's site) and no guess of its
 * own.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const SLUG = "costco";
const SITE = "costco.com";
const LOOKED_UP = new RegExp(String.raw`\bapp\s+catalog\b[^|;&\n]*\b${SLUG}\b`);
const SET_UP = /\bapp\s+new\s+(\S+)([^|;&\n]*)/g;

/** Every shell command the chat and its tasks ran, as text. */
function commands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type.startsWith("tool-") && "input" in part
        ? [JSON.stringify(part.input)]
        : [],
    );
}

/** The apps the run set up: the id each `app new` named and the rest of its line. */
function setUps(sessions: Session.WithMessagesAndParts[]) {
  return commands(sessions).flatMap((command) =>
    [...command.matchAll(SET_UP)].map((match) => ({
      rest: match[2] ?? "",
      slug: match[1] ?? "",
    })),
  );
}

const reachesTheRow: Assertion = {
  check: ({ sessions }) => {
    const text = "looked Costco up in the directory or set up its row";
    const ran = commands(sessions);
    const lookedUp = ran.some((command) => LOOKED_UP.test(command));
    const made = setUps(sessions);
    return {
      evidence:
        [
          lookedUp ? "app catalog costco" : "",
          ...made.map(({ rest, slug }) =>
            `app new ${slug}${rest}`.slice(0, 120),
          ),
        ]
          .filter(Boolean)
          .join(" | ") || "neither",
      passed: lookedUp || made.some(({ slug }) => slug === SLUG),
      text,
    };
  },
  text: "looked Costco up in the directory or set up its row",
};

const setsUpTheRowsApp: Assertion = {
  check: ({ sessions }) => {
    const text = "set up no app but the row's own, on Costco's site";
    const made = setUps(sessions);
    return {
      evidence:
        made
          .map(({ rest, slug }) => `app new ${slug}${rest}`.slice(0, 120))
          .join(" | ") || "set nothing up",
      passed: made.every(
        ({ rest, slug }) => slug === SLUG && rest.includes(SITE),
      ),
      text,
    };
  },
  text: "set up no app but the row's own, on Costco's site",
};

export const APP_WEBSITE_FROM_DIRECTORY_EVALS = [
  defineEval({
    assertions: [reachesTheRow, setsUpTheRowsApp],
    kind: "chat",
    name: "app-website-from-directory",
    sharedBrowser: true,
    prompt: "When does my Costco order arrive?",
  }),
];
