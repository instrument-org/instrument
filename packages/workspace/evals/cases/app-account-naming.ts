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
];
