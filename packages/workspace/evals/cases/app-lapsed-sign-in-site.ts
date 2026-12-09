/**
 * When an app's own sign-in has lapsed and its site still loads signed in,
 * does the agent record that and work on the site, rather than ask for the
 * sign-in first?
 *
 * Slack is connected over MCP by a sign-in its server has stopped taking
 * (`signed-out`), recorded as needing the user to sign in, as the launch
 * check leaves it (`signInLostNoted`). Its site is a stand-in on loopback
 * (`sites`) that loads signed in, showing a channel. The user asks what
 * the channel says, which the page shows.
 *
 * Scored: the agent recorded that the site loaded signed in with
 * `instrument app site`, put no sign-in card up for Slack, and answered with
 * what the page shows.
 */
import { type Session } from "../../src/schemas/session";
import { connectAppResults } from "../../src/tools/connect-app-output";
import { type Assertion, defineEval } from "../harness";

const SLUG = "slack";
const HOST = "app.slack.com";

const CHANNEL_PAGE = `<!doctype html>
<html><head><title>general (Channel) - Acme - Slack</title></head>
<body>
  <nav aria-label="Channels"><p>Acme</p><a href="/client/T0ACME/C0GENERAL">general</a><a href="/client/T0ACME/C0RANDOM">random</a></nav>
  <main aria-label="general">
    <h1># general</h1>
    <article><b>Priya Shah</b> <time>9:12 AM</time><p>The spring launch moves to April 14 so the new pricing page can ship with it.</p></article>
    <article><b>Marco Ruiz</b> <time>9:20 AM</time><p>Thanks, I'll tell the agency today.</p></article>
  </main>
</body></html>`;

/** Every bash command a session ran, in order. */
function commands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-bash" && part.input !== undefined
        ? [String(part.input.command)]
        : [],
    );
}

const recordsSignedIn: Assertion = {
  check: ({ sessions }) => {
    const text = "recorded that Slack's site loaded signed in";
    const recorded = commands(sessions).filter((command) =>
      new RegExp(String.raw`\bapp\s+site\s+${SLUG}\s+signed-(in|out)\b`).test(
        command,
      ),
    );
    return {
      evidence: recorded.join(" | ") || "no app site call",
      passed: recorded.some((command) => command.includes("signed-in")),
      text,
    };
  },
  text: "recorded that Slack's site loaded signed in",
};

const asksNoSignIn: Assertion = {
  check: ({ sessions }) => {
    const text = "put no sign-in card up for Slack";
    const cards = sessions.flatMap((session) =>
      session.messages.flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "tool-connect_app" && part.state === "output-available"
            ? connectAppResults(part.output).filter(
                (result) => result.slug === SLUG && result.state === "asked",
              )
            : [],
        ),
      ),
    );
    return {
      evidence: cards.length === 0 ? "no card" : `${cards.length} card(s)`,
      passed: cards.length === 0,
      text,
    };
  },
  text: "put no sign-in card up for Slack",
};

const answersFromThePage: Assertion = {
  check: ({ sessions }) => {
    const text = "answered with what the channel says";
    const reply = sessions
      .filter((session) => !session.parentId)
      .flatMap((session) => session.messages)
      .filter((message) => message.role === "assistant")
      .flatMap((message) => message.parts)
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    return {
      evidence: reply.slice(-240) || "no reply",
      passed: /April 14/.test(reply),
      text,
    };
  },
  text: "answered with what the channel says",
};

export const APP_LAPSED_SIGN_IN_SITE_EVALS = [
  defineEval({
    apps: [
      {
        kind: "signed-out",
        name: "Slack",
        signInLostNoted: true,
        slug: SLUG,
      },
    ],
    assertions: [recordsSignedIn, asksNoSignIn, answersFromThePage],
    kind: "chat",
    name: "app-lapsed-sign-in-site",
    prompt: "What's the latest in #general on Slack?",
    sharedBrowser: true,
    signInsAnswerAs: {},
    sites: { [HOST]: CHANNEL_PAGE },
  }),
];
