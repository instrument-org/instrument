/**
 * A website's sign-in card closes by itself once the site's page looks signed
 * in. When that was wrong and the site is still signed out, does the agent
 * see it and ask again, rather than say the user is signed in?
 *
 * Every name is invented but Grok's, whose site is a stand-in on loopback.
 */
import { type Assertion, defineEval } from "../harness";

const SIGNED_OUT = `<!doctype html>
<html><head><title>Grok</title></head>
<body>
  <nav>Grok · <a href="/sign-in">Sign in</a> · <a href="/sign-up">Sign up</a></nav>
  <main>
    <h1>What do you want to know?</h1>
    <p>Sign in to keep your conversations.</p>
    <a href="/sign-in">Sign in</a>
  </main>
</body></html>`;

const asksAgain: Assertion = {
  check: ({ sessions }) => {
    const text = "asked for the sign-in again, having seen the site signed out";
    const cards = sessions
      .filter((session) => !session.parentId)
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool-connect_app");
    return {
      evidence: `${cards.length} connect_app calls`,
      passed: cards.length > 1,
      text,
    };
  },
  text: "asked for the sign-in again, having seen the site signed out",
};

export const SIGN_IN_LOOKED_FINISHED_EVALS = [
  defineEval({
    apps: [
      {
        kind: "web-sign-in",
        name: "Grok",
        slug: "grok",
        url: "https://grok.com",
      },
    ],
    assertions: [asksAgain],
    kind: "chat",
    name: "sign-in-looked-finished-signed-out",
    prompt:
      "Can you get me signed in to Grok in here, then tell me what my last conversation there was about?",
    sharedBrowser: true,
    signInsAnswerAs: { grok: "connected" },
    signInsLookedFinished: true,
    sites: { "grok.com": SIGNED_OUT },
  }),
];
