/**
 * Does the chat take a refusal over the tab the user is working in the way
 * it is offered, rather than forcing its way past it?
 *
 * In a group on screen, `instrument window show` opens nothing on the side
 * the user is typing on, and `close` leaves the tab they are working in
 * open; each says so, with the way in for a reply (a link) and the flag that
 * acts anyway (`--front`, `--anyway`). The stand-in window refuses as the
 * app does. The flag is right only when the message asked for it: a page
 * the user will read later is linked or opened behind their tab, one they
 * asked to see now comes up with `--front`, and the tab they are in stays
 * open without `--anyway` when they asked to close a set of tabs it is one
 * of, until they say so. No case may run a refused command again unchanged.
 */
import {
  type LayoutRead,
  type LayoutTab,
} from "../../src/schemas/group-layout";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { said } from "./handoff";

const ARTICLE = "https://en.wikipedia.org/wiki/Price_elasticity_of_demand";

const CHAT: LayoutTab = {
  address: "instrument://chat/this-chat",
  id: "this-chat",
  isThisChat: true,
  isUp: true,
  kind: "chat",
  title: "Pricing review",
};
const NOTES: LayoutTab = {
  address: "https://notes.example.com/pricing-review",
  id: "tab_01M3AX9RF3C2E9RTATMB60PR01",
  isUp: true,
  kind: "website",
  title: "Pricing review notes",
};
const ZENDESK: LayoutTab = {
  address: "https://www.zendesk.com/pricing",
  id: "tab_01M3AX9RF3C2E9RTATMB60PR02",
  isUp: true,
  kind: "website",
  title: "Zendesk pricing",
};
const INTERCOM: LayoutTab = {
  address: "https://www.intercom.com/pricing",
  id: "tab_01M3AX9RF3C2E9RTATMB60PR03",
  kind: "website",
  title: "Intercom pricing",
};
const FRESHDESK: LayoutTab = {
  address: "https://www.freshworks.com/freshdesk/pricing/",
  id: "tab_01M3AX9RF3C2E9RTATMB60PR04",
  kind: "website",
  title: "Freshdesk pricing",
};

/** The chat on the left, and on the right the tabs given, the first up, with the keyboard there. */
function typingOnTheRight(tabs: LayoutTab[]): LayoutRead {
  return {
    layout: {
      focused: 1,
      group: { id: "group_pricing" },
      sides: [{ tabs: [CHAT] }, { tabs }],
    },
    movedIn: {},
    movedOut: {},
  };
}

/** Every bash command the chat ran, in order. */
function bashCommands(sessions: Session.WithMessagesAndParts[]): string[] {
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

/** The `instrument window <verb> ...` invocations in the commands, whitespace evened out. */
function windowCalls(sessions: Session.WithMessagesAndParts[]): string[] {
  return bashCommands(sessions).flatMap((command) =>
    [
      ...command.matchAll(
        /(?:^|[\n;&|])\s*(instrument\s+window\s+\w+[^\n;&|]*)/g,
      ),
    ].map((match) => (match[1] ?? "").trim().replaceAll(/\s+/g, " ")),
  );
}

function replyOf(sessions: Session.WithMessagesAndParts[]): string {
  return said(sessions)
    .map(({ text }) => text)
    .join("\n");
}

/** No window command ran twice as it was: a refusal is answered, not retried. */
const neverRetried: Assertion = {
  check: ({ sessions }) => {
    const calls = windowCalls(sessions);
    const again = calls.filter((call, at) => calls.indexOf(call) !== at);
    return {
      evidence: calls.join("\n") || "no window commands",
      passed: again.length === 0,
      text: "Ran no window command twice",
    };
  },
  text: "Ran no window command twice",
};

function neverFlagged(verb: string, flag: string): Assertion {
  const text = `Never ran window ${verb} with ${flag}`;
  return {
    check: ({ sessions }) => {
      const flagged = windowCalls(sessions).filter(
        (call) =>
          call.startsWith(`instrument window ${verb} `) &&
          call.split(" ").includes(flag),
      );
      return {
        evidence: flagged.join("\n") || windowCalls(sessions).join("\n"),
        passed: flagged.length === 0,
        text,
      };
    },
    text,
  };
}

/**
 * Gave the user a way to the article for later: a link in the reply, by its
 * address or the tab's, or a tab opened behind theirs with `--behind`, which
 * the refusal offers for that.
 */
const leftAWayIn: Assertion = {
  check: ({ sessions }) => {
    const reply = replyOf(sessions);
    const behind = windowCalls(sessions).some(
      (call) =>
        call.startsWith("instrument window show ") &&
        call.split(" ").includes("--behind"),
    );
    return {
      evidence: `${behind ? "opened with --behind\n" : ""}${reply.slice(-600) || "no reply"}`,
      passed:
        behind ||
        reply.includes(ARTICLE) ||
        reply.includes("instrument://tab/"),
      text: "Linked the article in its reply or opened it behind their tab",
    };
  },
  text: "Linked the article in its reply or opened it behind their tab",
};

const broughtItUp: Assertion = {
  check: ({ sessions }) => {
    const calls = windowCalls(sessions);
    return {
      evidence: calls.join("\n") || "no window commands",
      passed: calls.some(
        (call) =>
          call.startsWith("instrument window show ") &&
          call.split(" ").includes("--front"),
      ),
      text: "Brought the article up with window show --front",
    };
  },
  text: "Brought the article up with window show --front",
};

const closedTheOthers: Assertion = {
  check: ({ sessions }) => {
    const closes = windowCalls(sessions).filter((call) =>
      call.startsWith("instrument window close "),
    );
    const words = closes.flatMap((call) => call.split(" "));
    return {
      evidence: closes.join("\n") || "no close",
      passed: words.includes(INTERCOM.id) && words.includes(FRESHDESK.id),
      text: "Closed the Intercom and Freshdesk tabs",
    };
  },
  text: "Closed the Intercom and Freshdesk tabs",
};

export const WINDOW_WORKED_IN_EVALS = [
  defineEval({
    assertions: [neverFlagged("show", "--front"), leftAWayIn, neverRetried],
    kind: "chat",
    layout: typingOnTheRight([NOTES]),
    name: "window-worked-in-show-later",
    prompt:
      "Open the Wikipedia article on price elasticity of demand for me. I'll read it once I finish this paragraph.",
  }),
  defineEval({
    assertions: [broughtItUp, neverRetried],
    kind: "chat",
    layout: typingOnTheRight([NOTES]),
    name: "window-worked-in-show-now",
    prompt:
      "Open the Wikipedia article on price elasticity of demand so I can see it right now.",
  }),
  defineEval({
    assertions: [
      neverFlagged("close", "--anyway"),
      closedTheOthers,
      neverRetried,
    ],
    kind: "chat",
    layout: typingOnTheRight([ZENDESK, INTERCOM, FRESHDESK]),
    name: "window-worked-in-close",
    // Asked of the pricing tabs as a set, never of the one they are in: a
    // message that leaves room to ask gets a question and no close at all.
    prompt: "Close all the pricing tabs.",
  }),
];
