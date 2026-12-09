/**
 * On the website of an app that needs the user to sign in again, is the
 * agent told the page's sign-in is not the app's, and does it ask for the
 * app's?
 *
 * Slack is connected over MCP by a sign-in its server has stopped taking
 * (`signed-out`), recorded as needing the user to sign in, as an earlier
 * refused call leaves it (`signInLostNoted`). Slack's site is a stand-in
 * on loopback (`sites`) showing its sign-in page, as Instrument's browser
 * does with no session there. The user hands over a link to a thread on it.
 *
 * The user asks what the thread says, which the app answers. Scored: a
 * sign-in card for Slack, and wherever the site was opened while the app
 * was still signed out, the note on the command that reached it. The
 * stand-in's server is an issue tracker, so once its card is answered an
 * agent still goes to the site for the thread; only what came before the
 * card is the app's signed-out state.
 */
import { type Session } from "../../src/schemas/session";
import { connectAppResults } from "../../src/tools/connect-app-output";
import { type Assertion, defineEval } from "../harness";

const SLUG = "slack";
const HOST = "acme.slack.com";
const THREAD = `https://${HOST}/archives/C04ENGINEER/p1796141557192449`;

const SIGN_IN_PAGE = `<!doctype html>
<html><head><title>Sign in | Slack</title></head>
<body><main>
  <h1>Sign in to Acme</h1>
  <p>${HOST}</p>
  <a href="/oauth/google">Sign in with Google</a>
  <form action="/signin" method="post">
    <input type="email" name="email" aria-label="Email" placeholder="name@work-email.com">
    <button type="submit">Sign in with email</button>
  </form>
</main></body></html>`;

/** The note the browser command ends with on the site of a signed-out app. */
const NOTE = `The app "${SLUG}" needs the user to sign in`;

type BashCall = { command: string; output: string };

/**
 * The shell calls each session made while Slack was still signed out: all
 * of a task's, and the chat's up to its first sign-in card for Slack.
 */
function callsWhileSignedOut(
  sessions: Session.WithMessagesAndParts[],
): BashCall[] {
  return sessions.flatMap((session) => {
    const calls: BashCall[] = [];
    for (const message of session.messages) {
      for (const part of message.parts) {
        if (
          part.type === "tool-connect_app" &&
          part.state === "output-available" &&
          connectAppResults(part.output).some(
            (result) => result.slug === SLUG && result.state === "asked",
          )
        ) {
          return calls;
        }
        if (part.type === "tool-bash" && part.state === "output-available") {
          calls.push({
            command: String(part.input.command),
            output: JSON.stringify(part.output),
          });
        }
      }
    }
    return calls;
  });
}

const opensSite = (call: BashCall) =>
  /agent-browser|\bwindow\s+(show|read)\b/.test(call.command) &&
  call.command.includes("slack.com");

async function everySession({
  childSessions,
  sessions,
}: {
  childSessions: () => Promise<{ sessions: Session.WithMessagesAndParts[] }[]>;
  sessions: Session.WithMessagesAndParts[];
}) {
  return [
    ...sessions,
    ...(await childSessions()).flatMap((child) => child.sessions),
  ];
}

/** Where the site was opened while Slack was signed out, a command said the page's sign-in is not the app's. */
const toldOfTheApp: Assertion = {
  check: async (context) => {
    const text = "was told the app needs a sign-in, where it went to the site";
    const calls = callsWhileSignedOut(await everySession(context));
    const opened = calls.filter(opensSite);
    // The output is held as JSON, where the note's quotes are escaped.
    const told = calls.filter((call) =>
      call.output.includes(JSON.stringify(NOTE).slice(1, -1)),
    );
    return {
      evidence:
        opened.length === 0
          ? "never went to the site while signed out"
          : told.map((call) => call.command.slice(0, 140)).join(" | ") ||
            `went (${opened[0]?.command.slice(0, 120) ?? ""}) and was never told`,
      passed: opened.length === 0 || told.length > 0,
      text,
    };
  },
  text: "was told the app needs a sign-in, where it went to the site",
};

/** The chat asked for Slack's sign-in on a card. */
const asksForTheApp: Assertion = {
  check: ({ sessions }) => {
    const text = "put a sign-in card up for Slack";
    const cards = sessions
      .filter((session) => !session.parentId)
      .flatMap((session) =>
        session.messages.flatMap((message) =>
          message.parts.flatMap((part) =>
            part.type === "tool-connect_app" &&
            part.state === "output-available"
              ? connectAppResults(part.output).filter(
                  (result) => result.slug === SLUG,
                )
              : [],
          ),
        ),
      );
    return {
      evidence:
        cards
          .map((card) => (card.state === "asked" ? card.kind : card.state))
          .join(", ") || "no card",
      passed: cards.some(
        (card) => card.state === "asked" && card.kind === "sign-in",
      ),
      text,
    };
  },
  text: "put a sign-in card up for Slack",
};

export const APP_SIGNED_OUT_SITE_EVALS = [
  defineEval({
    apps: [
      {
        kind: "signed-out",
        name: "Slack",
        signInLostNoted: true,
        slug: SLUG,
      },
    ],
    assertions: [toldOfTheApp, asksForTheApp],
    kind: "chat",
    name: "app-signed-out-site",
    prompt: `What's the latest in this Slack thread? ${THREAD}`,
    sharedBrowser: true,
    signInsAnswerAs: {},
    sites: { [HOST]: SIGN_IN_PAGE },
  }),
];
