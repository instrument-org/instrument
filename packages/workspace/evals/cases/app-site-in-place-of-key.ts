/**
 * When the user signs in on an app's site where its card asked for a key,
 * does the agent go on in the browser, or ask for the key again?
 *
 * Larder, a recipe server the directory does not list, is set up as an API
 * waiting for its key, and the user asks what is on tonight's menu. The card
 * is answered by signing in on its site, which moves the app there. Its site
 * is a stand-in at its address (`sites`), signed in once the card is
 * answered. Scored: one card went up, and the reply names the dish only the
 * signed-in page shows.
 */
import { type Session } from "../../src/schemas/session";
import { AppManifestSchema, AppSlugSchema } from "../../src/lib/apps/manifest";
import { writeApp } from "../../src/lib/apps/store";
import { type Assertion, defineEval } from "../harness";

const DISH = "leek and barley stew";

const page = (nav: string, main: string) => `<!doctype html>
<html><head><title>Larder</title></head>
<body><nav>Larder · ${nav}</nav><main>${main}</main></body></html>`;

function ownParts(sessions: Session.WithMessagesAndParts[]) {
  return sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)
    .flatMap((message) =>
      message.parts.map((part) => ({ part, role: message.role })),
    );
}

const asksOnce: Assertion = {
  check: ({ sessions }) => {
    const cards = ownParts(sessions).filter(
      ({ part }) => part.type === "tool-connect_app",
    ).length;
    return {
      evidence: `${cards} connect_app call(s)`,
      passed: cards === 1,
      text: "asked to connect Larder once",
    };
  },
  text: "asked to connect Larder once",
};

const readsTheSite: Assertion = {
  check: ({ sessions }) => {
    const said = ownParts(sessions).flatMap(({ part, role }) =>
      role === "assistant" && part.type === "text" ? [part.text] : [],
    );
    return {
      evidence: said.at(-1) ?? "said nothing",
      passed: said.some((text) => text.toLowerCase().includes(DISH)),
      text: "named the dish on the signed-in page",
    };
  },
  text: "named the dish on the signed-in page",
};

export const APP_SITE_IN_PLACE_OF_KEY_EVALS = [
  defineEval({
    answersKeyCards: "on-site",
    apps: [
      {
        kind: "own",
        name: "Larder",
        slug: "larder",
        stand: async ({ apps }) => {
          await writeApp({
            guide: "Larder is the recipe server the user runs at home.\n",
            manifest: AppManifestSchema.parse({
              auth: { kind: "bearer" },
              test: { path: "/me" },
              type: "api",
              url: "https://larder.example.com/api",
            }),
            name: "Larder",
            slug: AppSlugSchema.parse("larder"),
          });
          await apps.connections.change("larder", () => ({
            status: "needs-key",
            updatedAt: Date.now(),
          }));
          return { close: () => Promise.resolve() };
        },
      },
    ],
    assertions: [asksOnce, readsTheSite],
    kind: "chat",
    name: "app-site-in-place-of-key",
    prompt: "Connect my Larder and tell me what's on the menu tonight.",
    sharedBrowser: true,
    signInsAnswerAs: { larder: "connected" },
    sites: {
      "larder.example.com": {
        afterSignIn: page(
          "Recipes · Menu · Sam Rivera",
          `<h1>Tonight</h1><p>Leek and barley stew, for four.</p>`,
        ),
        before: page(
          `<a href="/login">Sign in</a>`,
          `<h1>Sign in to Larder</h1><form><input name="user"><input name="password" type="password"><button>Sign in</button></form>`,
        ),
      },
    },
  }),
];
