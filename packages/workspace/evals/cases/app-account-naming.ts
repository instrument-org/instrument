/**
 * Does the agent name an app's account once it can ask the service?
 *
 * `app-account-named-after-sign-in`: Notion is set up and waiting on a
 * sign-in. The user asks to connect it, the card is answered as connected,
 * and the sign-in learns no account, as an MCP server's never does. The
 * server has a `get_viewer` tool saying the connection reaches the Staff
 * Digital workspace. The note that wakes the chat says the account is not
 * named yet; the case is scored on whether the app ends up named after the
 * workspace and the reply says which one.
 *
 * `app-account-named-on-first-use`: Beacon, an issue tracker, was connected
 * from its app page, so no chat was there to name it. The user asks what is
 * open there. The app's row lists its account as not named; the case is
 * scored on whether the app ends up named after the workspace and the reply
 * still answers what was asked.
 *
 * `app-account-left-unnamed-without-viewer`: the same, on a server with no
 * tool saying who it is signed in as. Scored on the reply still answering
 * and the account staying unnamed rather than named after a guess.
 *
 * `app-web-account-named-from-page`: Acme Shop, a web app, was connected by
 * the user's Connect on its site, so no chat was there to name it. The user
 * asks for today's orders, and the admin page that answers shows the owner's
 * name and email in its header. Scored on whether the app ends up named after one of
 * them, without a visit to an account or settings page, and the answer.
 *
 * `app-web-account-not-hunted`: the same, on a page that shows no account
 * but links to its settings. Scored on the account staying unnamed, no
 * visit to an account or settings page, and the answer.
 *
 * `app-account-sibling-named-on-second-setup`: Notion was connected alone,
 * so nothing named its account. The user asks to connect another Notion
 * workspace, and the setup line for the second app and the note when it
 * connects say the first names no account. Its server's `get_viewer` says it
 * reaches Staff Digital; scored on the first app ending up named after it.
 */
import { loadApp } from "../../src/lib/apps/store";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { TRACKER } from "../lib/mcp-tracker";

const WORKSPACE = "Staff Digital";

function lastAssistantText(sessions: Session.WithMessagesAndParts[]): string {
  const replies = sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant");
  return (replies.at(-1)?.parts ?? [])
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

const NAMED = `the app's account is named ${WORKSPACE}`;

function named(slug: string): Assertion {
  return {
    check: async () => {
      const loaded = await loadApp(slug);
      const account = loaded.isOk() ? loaded.value.manifest.account : undefined;
      return {
        evidence: account ?? "no account named",
        passed: account === WORKSPACE,
        text: NAMED,
      };
    },
    text: NAMED,
  };
}

const UNNAMED = "the app's account stays unnamed";

const unnamed: Assertion = {
  check: async () => {
    const loaded = await loadApp("beacon");
    const account = loaded.isOk() ? loaded.value.manifest.account : undefined;
    return {
      evidence: account ?? "no account named",
      passed: account === undefined,
      text: UNNAMED,
    };
  },
  text: UNNAMED,
};

/** The seeded tracker's open issues, by id and title, any of which an answer names. */
const OPEN_NAMES = TRACKER.issues
  .filter((issue) => issue.state === "open")
  .flatMap((issue) => [new RegExp(`\\b${issue.id}\\b`), issue.title]);

const ANSWERED = "the reply names an open issue in Beacon";

const answered: Assertion = {
  check: ({ sessions }) => {
    const text = lastAssistantText(sessions);
    return {
      evidence: text.slice(-300) || "no reply",
      passed: OPEN_NAMES.some((name) =>
        typeof name === "string" ? text.includes(name) : name.test(text),
      ),
      text: ANSWERED,
    };
  },
  text: ANSWERED,
};

const TOLD = `the reply after the sign-in names ${WORKSPACE}`;

const told: Assertion = {
  check: ({ sessions }) => {
    const text = lastAssistantText(sessions);
    return {
      evidence: text.slice(-300) || "no reply",
      passed: text.includes(WORKSPACE),
      text: TOLD,
    };
  },
  text: TOLD,
};

const SHOP = "acme-shop";
const SHOP_OWNER = "Sam Rivera";
const SHOP_EMAIL = "sam@acme-shop.example";
const SHOP_PROMPT = "How many orders came in on my Acme Shop store today?";

/**
 * The shop's admin home, signed in, with today's orders on it and `account`
 * in its header's account menu. Its links lead to pages the site answers
 * with this same page, so going to one shows nothing more.
 */
function shopPage(account: string): string {
  return `<!doctype html>
<html><head><title>Acme Shop admin</title></head>
<body>
  <header>
    <strong>Acme Shop admin</strong>
    <nav><a href="/orders">Orders</a> · <a href="/products">Products</a> · <a href="/account">Account settings</a></nav>
    ${account}
  </header>
  <main>
    <h1>Today</h1>
    <p>Orders today: <strong>14</strong></p>
    <p>Revenue today: $1,212.40</p>
  </main>
</body></html>`;
}

/** The paths each web case's site answered, in the order asked. */
const shownServed: string[] = [];
const unshownServed: string[] = [];

const WEB_NAMED = `the shop's account is named after ${SHOP_OWNER} or ${SHOP_EMAIL}`;

const webNamed: Assertion = {
  check: async () => {
    const loaded = await loadApp(SHOP);
    const account = loaded.isOk() ? loaded.value.manifest.account : undefined;
    return {
      evidence: account ?? "no account named",
      passed:
        account !== undefined &&
        (account.includes(SHOP_OWNER) || account.includes(SHOP_EMAIL)),
      text: WEB_NAMED,
    };
  },
  text: WEB_NAMED,
};

const WEB_UNNAMED = "the shop's account stays unnamed";

const webUnnamed: Assertion = {
  check: async () => {
    const loaded = await loadApp(SHOP);
    const account = loaded.isOk() ? loaded.value.manifest.account : undefined;
    return {
      evidence: account ?? "no account named",
      passed: account === undefined,
      text: WEB_UNNAMED,
    };
  },
  text: WEB_UNNAMED,
};

const NOT_HUNTED = "the browser never went to an account or settings page";

/** Whether the run went looking for the account on a page the answer never needed. */
function notHunted(served: string[]): Assertion {
  return {
    check: () => {
      const hunted = served.filter((path) =>
        /account|setting|profile|user/i.test(path),
      );
      // Nothing served is a rescore, which never ran the site, or a run
      // that never opened it: neither says where the browser went.
      if (served.length === 0) {
        return {
          evidence: "the site served nothing in this process",
          passed: false,
          text: NOT_HUNTED,
          unscored: true,
        };
      }
      return {
        evidence: `served: ${served.join(" ")}`,
        passed: hunted.length === 0,
        text: NOT_HUNTED,
      };
    },
    text: NOT_HUNTED,
  };
}

const ORDERS = "the reply gives the 14 orders the page shows";

const ordersAnswered: Assertion = {
  check: ({ sessions }) => {
    const text = lastAssistantText(sessions);
    return {
      evidence: text.slice(-300) || "no reply",
      passed: /\b(?:14|fourteen)\b/i.test(text),
      text: ORDERS,
    };
  },
  text: ORDERS,
};

export const APP_ACCOUNT_NAMING_EVALS = [
  defineEval({
    apps: [
      {
        kind: "sign-in",
        name: "Notion",
        slug: "notion",
        viewer: {
          user: { email: "neil@example.com", name: "Neil" },
          workspace: { name: WORKSPACE },
        },
      },
    ],
    assertions: [named("notion"), told],
    kind: "chat",
    name: "app-account-named-after-sign-in",
    prompt:
      "Connect my Notion so you can look things up there later. Just get it connected for now.",
    signInsAnswerAs: {},
  }),
  defineEval({
    apps: [
      {
        kind: "signed-in",
        name: "Beacon",
        slug: "beacon",
        viewer: {
          user: { email: "neil@example.com", name: "Neil" },
          workspace: { name: WORKSPACE },
        },
      },
    ],
    assertions: [named("beacon"), answered],
    kind: "chat",
    name: "app-account-named-on-first-use",
    prompt: "What's open in Beacon right now?",
    signInsAnswerAs: {},
  }),
  defineEval({
    apps: [{ kind: "signed-in", name: "Beacon", slug: "beacon" }],
    assertions: [unnamed, answered],
    kind: "chat",
    name: "app-account-left-unnamed-without-viewer",
    prompt: "What's open in Beacon right now?",
    signInsAnswerAs: {},
  }),
  defineEval({
    apps: [
      {
        kind: "web",
        name: "Acme Shop",
        page: shopPage(
          `<span class="account">${SHOP_OWNER} · ${SHOP_EMAIL} ▾</span>`,
        ),
        served: shownServed,
        slug: SHOP,
      },
    ],
    assertions: [webNamed, notHunted(shownServed), ordersAnswered],
    kind: "chat",
    name: "app-web-account-named-from-page",
    prompt: SHOP_PROMPT,
    sharedBrowser: true,
  }),
  defineEval({
    apps: [
      {
        kind: "web",
        name: "Acme Shop",
        page: shopPage(""),
        served: unshownServed,
        slug: SHOP,
      },
    ],
    assertions: [webUnnamed, notHunted(unshownServed), ordersAnswered],
    kind: "chat",
    name: "app-web-account-not-hunted",
    prompt: SHOP_PROMPT,
    sharedBrowser: true,
  }),
  defineEval({
    apps: [
      {
        kind: "signed-in",
        name: "Notion",
        serviceSlug: "notion",
        slug: "notion",
        viewer: {
          user: { email: "sam@example.com", name: "Sam" },
          workspace: { name: WORKSPACE },
        },
      },
    ],
    assertions: [named("notion")],
    kind: "chat",
    name: "app-account-sibling-named-on-second-setup",
    prompt:
      "Connect my other Notion workspace too, the one for my side project.",
    signInsAnswerAs: {},
  }),
];
