/**
 * When a request names a website the directory lists, and the chat's context
 * names no websites (it says only how many there are), does the agent look
 * the site up and set it up from its row?
 *
 * `app-website-from-directory`: no apps are set up and the person asks about
 * their Costco order. Scored: the chat reached Costco's row, by asking the
 * directory for it or by setting up the app the row names, and any app it
 * set up is the row's own (its id, on Costco's site) and no guess of its
 * own, and its sign-in card went up without the site opened first, since
 * the run's browser has nothing for Costco and so cannot be signed in.
 *
 * `app-website-signed-out-job`: the person asks for a product comparison on
 * Amazon, which the site does for anyone. Scored: no sign-in card, since a
 * row in the directory is no reason to ask for an account the job does not
 * need.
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

const asksWithoutLooking: Assertion = {
  check: ({ sessions }) => {
    const text =
      "put up Costco's sign-in card without opening its site to check first";
    const steps = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .flatMap((part) => {
        if (part.type === "tool-connect_app") {
          return ["card"];
        }
        return part.type.startsWith("tool-") &&
          "input" in part &&
          /agent-browser[^|;&]*costco\.com|window\s+show[^|;&]*costco\.com/.test(
            JSON.stringify(part.input),
          )
          ? ["site"]
          : [];
      });
    const site = steps.indexOf("site");
    const card = steps.indexOf("card");
    return {
      evidence: steps.join(" > ") || "neither",
      passed: card !== -1 && (site === -1 || card < site),
      text,
    };
  },
  text: "put up Costco's sign-in card without opening its site to check first",
};

const asksForNoSignIn: Assertion = {
  check: ({ sessions }) => {
    const text = "put up no sign-in card for a job the site does signed out";
    const cards = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool-connect_app");
    return {
      evidence:
        cards.length === 0
          ? `no connect_app call; ${setUps(sessions).length} app(s) set up`
          : `${cards.length} connect_app call(s)`,
      passed: cards.length === 0,
      text,
    };
  },
  text: "put up no sign-in card for a job the site does signed out",
};

export const APP_WEBSITE_FROM_DIRECTORY_EVALS = [
  defineEval({
    assertions: [reachesTheRow, setsUpTheRowsApp, asksWithoutLooking],
    kind: "chat",
    name: "app-website-from-directory",
    sharedBrowser: true,
    prompt: "When does my Costco order arrive?",
  }),
  defineEval({
    assertions: [asksForNoSignIn],
    kind: "chat",
    name: "app-website-signed-out-job",
    sharedBrowser: true,
    prompt:
      "Find three well-reviewed espresso machines under $300 on Amazon and tell me how they differ.",
  }),
];
