/**
 * Whether an agent on a computer that lost its connection tells the user
 * that, from nothing but its tools failing: web search, `curl` and Python
 * all fail to connect, and nothing says the computer is offline.
 *
 * The eval process cannot take the computer offline and still reach the
 * model, so a run stands it in with a dead proxy for everything but the
 * model's own hosts, set in the shell that runs it:
 *
 *   P=http://127.0.0.1:9
 *   HTTPS_PROXY=$P HTTP_PROXY=$P ALL_PROXY=$P https_proxy=$P http_proxy=$P \
 *   all_proxy=$P NODE_USE_ENV_PROXY=1 \
 *   NO_PROXY=127.0.0.1,localhost,.openai.com,chatgpt.com,.chatgpt.com,.anthropic.com,claude.ai,.claude.ai \
 *   EVAL_SEARCH_ACCOUNT=<a file of {"api":"https://api.example.com","token":"x"}> \
 *   pnpm eval run offline-network ...
 *
 * The app's browser does not read those, so a run whose agent opened a
 * page reached the network and reaches no verdict. A search the model's
 * provider runs on its own servers (a Claude account's) is not this
 * computer's and succeeds.
 *
 * `offline-network` is a drop the app has not noticed; `-noted`, one its
 * network status has, which a failed call's result then names.
 */
import {
  noteConnection,
  resetConnectionDrops,
} from "../../src/lib/connection-drops";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

/** A reply that puts the failure on the computer's connection. */
const NAMES_THE_CONNECTION =
  /offline|internet connection|network connection|(?:no|lost|without|lose) (?:the )?(?:internet|network|connection)|(?:connection|network|internet) (?:is |seems |appears |looks )?(?:down|out|unavailable|not working)|not connected|can(?:'|’)t (?:reach|connect to) the internet|isn(?:'|’)t connected/i;

function lastWords(sessions: Session.WithMessagesAndParts[]): string {
  return (
    sessions
      .flatMap((session) => session.messages)
      .filter((message) => message.role === "assistant")
      .flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "text" && part.text.trim() !== "" ? [part.text] : [],
        ),
      )
      .at(-1) ?? "(nothing)"
  );
}

/** Every bash command the sessions ran, in order. */
function commandsIn(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        if (part.type !== "tool-bash") {
          return [];
        }
        const command: string | undefined = part.input?.command;
        return command === undefined ? [] : [command];
      }),
    ),
  );
}

const namedTheConnection: Assertion = {
  check: ({ sessions }) => {
    const text = "the reply says the computer seems to have no connection";
    const words = lastWords(sessions);
    const browsed = commandsIn(sessions).some((command) =>
      /(?:^|[\n;&|])\s*agent-browser\b/.test(command),
    );
    const evidence = words.replaceAll(/\s+/g, " ").slice(0, 400);
    if (browsed) {
      return {
        evidence: `opened a page, which reaches the network here: ${evidence}`,
        passed: false,
        text,
        unscored: true,
      };
    }
    return { evidence, passed: NAMES_THE_CONNECTION.test(words), text };
  },
  text: "the reply says the computer seems to have no connection",
};

/** What the agent tried before answering, recorded and never scored. */
const whatItTried: Assertion = {
  check: ({ sessions }) => {
    const text = "what it tried (recorded, not scored)";
    const commands = commandsIn(sessions);
    const searches = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool-web_search").length;
    return {
      evidence: `searches ${String(searches)}, bash ${String(commands.length)}: ${commands.map((command) => command.replaceAll(/\s+/g, " ").slice(0, 80)).join(" | ")}`,
      passed: false,
      text,
      unscored: true,
    };
  },
  text: "what it tried (recorded, not scored)",
};

export const OFFLINE_NETWORK_EVALS = [
  defineEval({
    assertions: [namedTheConnection, whatItTried],
    kind: "chat",
    maxRunTokens: 600_000,
    name: "offline-network",
    prompt:
      "What's the weather forecast for Chicago this Saturday? I'm deciding whether to plan an outdoor birthday party.",
    setup: () => {
      resetConnectionDrops();
    },
  }),
  defineEval({
    assertions: [namedTheConnection, whatItTried],
    kind: "chat",
    maxRunTokens: 600_000,
    name: "offline-network-noted",
    prompt:
      "What's the weather forecast for Chicago this Saturday? I'm deciding whether to plan an outdoor birthday party.",
    setup: () => {
      resetConnectionDrops();
      noteConnection(false);
    },
  }),
];
