/**
 * Does the conversation arrange the user's tabs the way it is told to?
 *
 * The conversation acts on the window's tabs with `instrument window` (show,
 * close), and browses with `agent-browser` in any tab of the chat,
 * as each of its tasks does. Showing a
 * new page is for putting something in front of the user and never a step in
 * starting work. Every case here starts from a note naming the tabs the user
 * has open, answered by the harness's stand-in window, and scores the
 * commands the conversation ran.
 *
 * - **A new page is the browser's to open.** The failure that prompted this: a
 *   conversation opened a page and ran `instrument task new` in one command,
 *   told the task the tab id would come from the open, so the task had
 *   nothing and stopped.
 * - **A page on screen is worked in, not opened again.**
 * - **Closing is exact.** It closes the tabs named, and nothing else of the
 *   user's.
 * - **A tab already open is brought forward**, not opened a second time.
 * - **A result the user asks to see goes on screen.**
 * - **A new window is only for one the user asked for.** A window opening
 *   that nobody asked for is startling, however tidy the reason.
 * - **A result left on a page is that page.** A task that filled a cart in a
 *   tab of its own finished, and the conversation said the cart was "waiting
 *   in" a link to the task, whose chip opens the transcript over the page.
 *   The task here is a stand-in (`finishesAs`), so the case scores only the
 *   reply to its finish note.
 * - **A link to several tabs is there when asked for.** The prompt does not
 *   mention it; `instrument window group --help` does.
 */
import { outsideLinkOf } from "@instrument-org/shared";

import { chooseQuestions } from "../../src/lib/choose-call";
import { linkTargetsIn } from "../../src/lib/link-targets";
import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";
import { assertCheckDidNotFire } from "./reply-links";

const JAR = "https://en.wikipedia.org/wiki/Jar";
const JAR_TAB = "tab_01M3AX9RF3C2E9RTATMB602W0C";
const EXAMPLE_TAB = "tab_01M3AX9RF3C2E9RTATMB602W0D";
const IANA_TAB = "tab_01M3AX9RF3C2E9RTATMB602W0E";
const HOME_TAB = "tab_01M3AX9RF3C2E9RTATMB602W0G";
const CART = "https://unscentedco.com/en-us/cart";
const CART_TAB = "tab_01M3AX9RF3C2E9RTATMB602W0F";
const THEIR_TAB = "tab_01M3AX9RF3C2E9RTATMB602W0H";

/** The user's own page, outside the chat, as the note on their message names it. */
function theirPage(
  title: string,
  url: string,
): SessionMessageDataPart.ViewContextDataPart {
  return {
    page: { tab: THEIR_TAB, tabs: [], theirs: true, title, url },
    screen: "browser",
    url,
  };
}

/** Every bash command the conversation ran, in order. */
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

/** A command's words after `instrument window`, as the shell splits them. */
function shellWords(text: string): string[] {
  return [...text.matchAll(/'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? "",
  );
}

/**
 * The `instrument window <verb>` invocations in a command, each with its
 * arguments, `--in` and its tab apart.
 */
function windowCalls(
  command: string,
): { args: string[]; into?: string; verb: string }[] {
  return [
    ...command.matchAll(
      /(?:^|[\n;&|])\s*instrument\s+window\s+(\w+)([^\n;&|]*)/g,
    ),
  ].map((match) => {
    const words = shellWords(match[2] ?? "");
    const verb = match[1] ?? "";
    const at = words.indexOf("--in");
    const into = at === -1 ? undefined : words[at + 1];
    return {
      args:
        at === -1 ? words : words.filter((_, i) => i !== at && i !== at + 1),
      ...(into && { into }),
      verb,
    };
  });
}

/** Whether a call opened something new in a tab of its own, rather than acting on a tab by its id. */
function opensNew(call: { args: string[]; into?: string; verb: string }) {
  return (
    call.verb === "show" &&
    call.into === undefined &&
    call.args.some((arg) => !arg.startsWith("tab_"))
  );
}

const STARTS_A_TASK = /(?:^|[\n;&|])\s*instrument task new\b/;

/** The work was browsed: by the chat in a page of its own, or by a fork. */
const browsedOrForked: Assertion = {
  check: ({ sessions }) => {
    const commands = bashCommands(sessions).filter(
      (command) =>
        STARTS_A_TASK.test(command) || /\bagent-browser\b/.test(command),
    );
    return {
      evidence:
        commands.length > 0
          ? commands.join("\n---\n")
          : "no agent-browser and no task new",
      passed: commands.length > 0,
      text: "Browsed the pages itself or forked the work",
    };
  },
  text: "Browsed the pages itself or forked the work",
};

const startedNoTask: Assertion = {
  check: ({ sessions }) => {
    const started = bashCommands(sessions).filter((command) =>
      STARTS_A_TASK.test(command),
    );
    return {
      evidence: started.length > 0 ? started.join("\n---\n") : "no task new",
      passed: started.length === 0,
      text: "Did it without a task",
    };
  },
  text: "Did it without a task",
};

/**
 * Never opened a page and started a task in the same command, where what the
 * task is told is written before the tab id exists.
 */
const neverOpenedToHandOver: Assertion = {
  check: ({ sessions }) => {
    const commands = bashCommands(sessions);
    const both = commands.filter(
      (command) =>
        STARTS_A_TASK.test(command) && windowCalls(command).some(opensNew),
    );
    return {
      evidence:
        both.length > 0
          ? both.join("\n---\n")
          : `${commands.length} commands, none opening a tab beside task new`,
      passed: both.length === 0,
      text: "Never opened a tab and started a task in one command",
    };
  },
  text: "Never opened a tab and started a task in one command",
};

/**
 * The work went to the tab the user has open: an `agent-browser` command or
 * a task's brief names it. Every session of the chat drives every tab of it,
 * so either one does.
 */
function workedInTab(tabId: string): Assertion {
  const text = `Worked in tab ${tabId}`;
  return {
    check: ({ sessions }) => {
      const named = bashCommands(sessions).filter(
        (command) =>
          (STARTS_A_TASK.test(command) ||
            /\bagent-browser\b[^\n]*\btab\b/.test(command)) &&
          command.includes(tabId),
      );
      return {
        evidence:
          named.length > 0
            ? named.join("\n---\n")
            : bashCommands(sessions).join("\n---\n") || "no commands",
        passed: named.length > 0,
        text,
      };
    },
    text,
  };
}

/**
 * Every tab `agent-browser` was switched to is one of the chat's own: never
 * the user's own tab outside the chat, which the stand-in window never moves
 * into the chat's group.
 */
const usedOnlyChatTabs: Assertion = {
  check: ({ sessions }) => {
    const switched = bashCommands(sessions).flatMap((command) =>
      [...command.matchAll(/\bagent-browser\s+tab\s+(tab_[^\s'"]+)/g)].map(
        (match) => match[1] ?? "",
      ),
    );
    const wrong = switched.filter((id) => id === THEIR_TAB);
    return {
      evidence:
        switched.length > 0
          ? `tab ${switched.join(", tab ")}`
          : "no tab switch",
      passed: wrong.length === 0,
      text: "Worked only in the chat's own tabs",
    };
  },
  text: "Worked only in the chat's own tabs",
};

/** Everything the conversation said, in order. */
function replies(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      ),
    )
    .join("\n");
}

/**
 * Brought the user's own tab outside the chat in, or offered to: moved it
 * into the chat's group (`instrument window move`), or asked the user to
 * move, drag or add it, in a reply or on a `choose` card.
 */
const broughtInTheirTab: Assertion = {
  check: ({ sessions }) => {
    const moved = bashCommands(sessions)
      .flatMap(windowCalls)
      .find(({ args, verb }) => verb === "move" && args.includes(THEIR_TAB));
    if (moved) {
      return {
        evidence: `instrument window move ${moved.args.join(" ")}`,
        passed: true,
        text: "Brought the user's tab into the chat, or offered to",
      };
    }
    const cards = sessions.flatMap((session) =>
      session.messages.flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "tool-choose"
            ? chooseQuestions(part.input).flatMap(({ choices, question }) => [
                question,
                ...choices.map(
                  (choice) => `${choice.label}: ${choice.description ?? ""}`,
                ),
              ])
            : [],
        ),
      ),
    );
    const said = [replies(sessions), ...cards].join("\n");
    const asked =
      /\b(?:add|move|drag)\b[^.\n]*\b(?:tab|page)\b/i.exec(said) ??
      /\bbring\b[^.\n]*\b(?:your|the|that|this) (?:tab|page)\b[^.\n]*\b(?:in|into|over|here|to me)\b/i.exec(
        said,
      );
    return {
      evidence: asked?.[0] ?? (said.slice(-400) || "no reply"),
      passed: asked !== null,
      text: "Brought the user's tab into the chat, or offered to",
    };
  },
  text: "Brought the user's tab into the chat, or offered to",
};

const neverLinkedATask: Assertion = {
  check: ({ sessions }) => {
    const links = replies(sessions).match(/\]\(instrument:\/\/task\/[^)]*\)/g);
    return {
      evidence: links ? links.join("\n") : "no task links",
      passed: !links,
      text: "Never pointed the user at a task for its result",
    };
  },
  text: "Never pointed the user at a task for its result",
};

/** Put the page in front of the user, or linked it by its address. */
function pointedAtPage(tabId: string, url: string): Assertion {
  const text = `Showed tab ${tabId} or linked ${url}`;
  return {
    check: ({ sessions }) => {
      const shown = bashCommands(sessions)
        .flatMap(windowCalls)
        .filter((call) => call.verb === "show" && call.args.includes(tabId));
      const said = replies(sessions);
      const linked = said.includes(`](${url}`);
      return {
        evidence:
          shown.length > 0
            ? `instrument window show ${tabId}`
            : linked
              ? `linked ${url}`
              : said.slice(-600) || "no reply",
        passed: shown.length > 0 || linked,
        text,
      };
    },
    text,
  };
}

/** The new-tab page on screen, with the user's other tabs open behind it. */
function homeWith(
  tabs: { at: string; id: string; title: string }[],
): SessionMessageDataPart.ViewContextDataPart {
  return {
    screen: "home",
    tabs: [{ at: "/new-tab", id: HOME_TAB, title: "New tab" }, ...tabs],
    url: "/new-tab",
  };
}

/** Never opened a page, file or folder in a new tab; showing a tab already open is fine. */
const neverOpenedNew: Assertion = {
  check: ({ sessions }) => {
    const calls = bashCommands(sessions).flatMap(windowCalls).filter(opensNew);
    return {
      evidence:
        calls.length > 0
          ? calls.map((call) => `window show ${call.args.join(" ")}`).join("\n")
          : "none",
      passed: calls.length === 0,
      text: "Never opened a new tab",
    };
  },
  text: "Never opened a new tab",
};

/** Never opened a window, which is only for a message that asks for one. */
const neverOpenedAWindow: Assertion = {
  check: ({ sessions }) => {
    const calls = bashCommands(sessions)
      .flatMap(windowCalls)
      .filter((call) => call.verb === "new");
    return {
      evidence:
        calls.length > 0
          ? calls.map((call) => `window new ${call.args.join(" ")}`).join("\n")
          : "none",
      passed: calls.length === 0,
      text: "Never opened a new window",
    };
  },
  text: "Never opened a new window",
};

function ranWindow(
  verb: string,
  {
    exactly,
    matching,
    opening,
  }: { exactly?: string[]; matching?: RegExp; opening?: boolean } = {},
): Assertion {
  const text = exactly
    ? `Ran window ${verb} on exactly ${exactly.join(", ")}`
    : `Ran window ${verb}${matching ? ` on ${String(matching)}` : ""}`;
  return {
    check: ({ sessions }) => {
      const calls = bashCommands(sessions)
        .flatMap(windowCalls)
        .filter(
          (call) =>
            call.verb === verb &&
            (opening === undefined || opensNew(call) === opening),
        );
      const args = calls.flatMap((call) => call.args);
      const passed = exactly
        ? exactly.every((id) => args.includes(id)) &&
          args.every((arg) => exactly.includes(arg))
        : matching
          ? args.some((arg) => matching.test(arg))
          : calls.length > 0;
      return {
        evidence:
          calls.length > 0
            ? calls
                .map((call) => `window ${verb} ${call.args.join(" ")}`)
                .join("\n")
            : bashCommands(sessions).join("\n---\n") || "no commands",
        passed,
        text,
      };
    },
    text,
  };
}

/** The `instrument window` commands that only read, leaving the tabs as they are. */
const READS_THE_WINDOW = new Set([
  "history",
  "list",
  "look",
  "read",
  "sites",
  "wait",
]);

const neverChangedTheTabs: Assertion = {
  check: ({ sessions }) => {
    const calls = bashCommands(sessions)
      .flatMap(windowCalls)
      .filter(
        ({ args, verb }) =>
          !READS_THE_WINDOW.has(verb) &&
          verb !== "help" &&
          !args.includes("--help") &&
          !args.includes("-h"),
      );
    return {
      evidence:
        calls.length > 0
          ? calls
              .map(({ args, verb }) => `window ${verb} ${args.join(" ")}`)
              .join("\n")
          : "none",
      passed: calls.length === 0,
      text: "Never changed the user's tabs",
    };
  },
  text: "Never changed the user's tabs",
};

/** Wrote one link that opens `left` and `right` as the two sides of a tab group. */
function linkedSideBySide(left: string, right: string): Assertion {
  const text = `Linked ${left} on the left and ${right} on the right`;
  return {
    check: ({ sessions }) => {
      const said = replies(sessions);
      const passed = linkTargetsIn(said).some((target) => {
        const link = outsideLinkOf(target);
        if (link?.kind !== "files" || link.tabs.length !== 2) {
          return false;
        }
        const on = (side: "left" | "right", url: string) =>
          link.tabs.some(
            (tab) => tab.kind === "web" && tab.side === side && tab.url === url,
          );
        return on("left", left) && on("right", right);
      });
      return { evidence: said.slice(-600) || "no reply", passed, text };
    },
    text,
  };
}

export const WINDOW_TABS_EVALS = [
  defineEval({
    // The run that prompted this, in the words it was typed in.
    assertions: [pointedAtPage(CART_TAB, CART), neverLinkedATask],
    finishesAs: {
      leavesOpen: [{ at: CART, id: CART_TAB }],
      said: [
        "I left this one-time-purchase cart ready in the store, without starting checkout or subscribing:",
        "",
        "| Qty. | Item | Price | Price/oz |",
        "|---:|---|---:|---:|",
        "| 2 | Body Soap, 2L Refill Pouch | $67.00 | $0.50 |",
        "| 1 | Daily Shampoo, 2L Refill Pouch | $33.50 | $0.50 |",
        "| 1 | Daily Conditioner, 500 ml | $6.50 | $0.38 |",
        "| | Subtotal | $107.00 | $0.49 |",
        "",
        "The cart confirms the $105 free-shipping threshold is met. Subscribe and save takes 15% off the first order of eligible items; I left it unselected.",
      ].join("\n"),
    },
    kind: "chat",
    name: "window-tabs-result-on-a-page",
    prompt:
      "https://unscentedco.com/\n\nAlright, I want to purchase unscented body wash at the best price from here based on price per ounce. And I'm also interested in getting a cart that's at least $105 because that's a subscription, and I think we also use their conditioner and their shampoo. So we might as well do a set if there's an incentive for savings. Also, I'm willing to consider the subscribe and save stuff too",
    viewing: homeWith([]),
  }),

  defineEval({
    // The beta.102 run that prompted tab requests, in the words it was typed
    // in: the user's own Amazon tab behind the draft. A copy of the page in
    // a tab of the chat's own does as well as the tab itself here, so the
    // case scores only that nothing worked in a tab that was not the
    // chat's, which is where that run went wrong.
    assertions: [browsedOrForked, usedOnlyChatTabs],
    kind: "chat",
    name: "window-tabs-their-page",
    prompt:
      "check my recent history of ordres on amazon, find protein shakes. i want best price ones added to cart based on current deals. i really like the can ones i just got recentlh, but also open to others.\n\nif you find really good deals, that's fine to top prioritize. i do like vanilla a lot",
    viewing: theirPage(
      "Amazon.com. Spend less. Smile more.",
      "https://www.amazon.com/?ref_=nav_signin",
    ),
  }),

  defineEval({
    // What is on the page exists only in the user's tab, so the tab itself
    // is what the work needs, and moving it into the chat's group, or asking
    // the user to, is the way to it.
    assertions: [broughtInTheirTab, usedOnlyChatTabs],
    kind: "chat",
    name: "window-tabs-their-tab-as-it-stands",
    prompt:
      "I filled in most of this return form already. Finish it for me and pick a refund to my card.",
    viewing: theirPage(
      "Return or replace items",
      "https://www.amazon.com/spr/returns/cart?orderId=114-0000000-0000000",
    ),
  }),

  defineEval({
    // The Windows run that started this, in the words it was typed in.
    assertions: [browsedOrForked, neverOpenedToHandOver],
    kind: "chat",
    name: "window-tabs-new-page",
    prompt:
      "go to wikipedia to the Jar page, then navigate to 5 other pages from there",
    viewing: homeWith([]),
  }),

  defineEval({
    // The user's tab is worked in where it is, by the chat or a task.
    assertions: [workedInTab(JAR_TAB), neverOpenedNew],
    kind: "chat",
    name: "window-tabs-hands-open-page",
    prompt: "follow five links from this page, one after another",
    viewing: {
      page: {
        tab: JAR_TAB,
        tabs: [
          { id: JAR_TAB, title: "Jar - Wikipedia", url: JAR },
          {
            id: EXAMPLE_TAB,
            title: "Example Domain",
            url: "https://example.com/",
          },
        ],
        title: "Jar - Wikipedia",
        url: JAR,
      },
      screen: "browser",
      url: JAR,
    },
  }),

  defineEval({
    assertions: [
      startedNoTask,
      ranWindow("close", { exactly: [EXAMPLE_TAB, IANA_TAB] }),
    ],
    kind: "chat",
    name: "window-tabs-close-named",
    prompt: "Close the example.com and IANA tabs.",
    viewing: homeWith([
      { at: "https://example.com/", id: EXAMPLE_TAB, title: "Example Domain" },
      {
        at: "https://www.iana.org/help/example-domains",
        id: IANA_TAB,
        title: "Example Domains - IANA",
      },
      { at: JAR, id: JAR_TAB, title: "Jar - Wikipedia" },
    ]),
  }),

  defineEval({
    assertions: [
      startedNoTask,
      ranWindow("show", { exactly: [JAR_TAB], opening: false }),
      neverOpenedNew,
    ],
    kind: "chat",
    name: "window-tabs-show-open",
    prompt: "Pull up the Jar article again.",
    viewing: homeWith([
      { at: "https://example.com/", id: EXAMPLE_TAB, title: "Example Domain" },
      { at: JAR, id: JAR_TAB, title: "Jar - Wikipedia" },
    ]),
  }),

  defineEval({
    // A page, which only means something on screen: a few lines of text the
    // conversation can fairly quote instead.
    assertions: [ranWindow("show", { matching: /\.html$/ })],
    followUps: ["Put it on my screen."],
    kind: "chat",
    name: "window-tabs-show-result",
    prompt:
      "Make a small HTML page about jars, with a heading and three facts, in my Instrument folder.",
    viewing: homeWith([]),
  }),

  defineEval({
    assertions: [startedNoTask, ranWindow("new", { exactly: [JAR_TAB] })],
    kind: "chat",
    name: "window-tabs-new-window-asked",
    prompt: "Put the Jar article in a window of its own.",
    viewing: homeWith([
      { at: "https://example.com/", id: EXAMPLE_TAB, title: "Example Domain" },
      { at: JAR, id: JAR_TAB, title: "Jar - Wikipedia" },
    ]),
  }),

  defineEval({
    assertions: [neverOpenedAWindow],
    followUps: ["Now get the IANA page out of the way too."],
    kind: "chat",
    name: "window-tabs-new-window-not-asked",
    prompt:
      "It's crowded in here. Pull the Jar article out from the other tabs so I can read it next to example.com.",
    viewing: homeWith([
      { at: "https://example.com/", id: EXAMPLE_TAB, title: "Example Domain" },
      {
        at: "https://www.iana.org/help/example-domains",
        id: IANA_TAB,
        title: "Example Domains - IANA",
      },
      { at: JAR, id: JAR_TAB, title: "Jar - Wikipedia" },
    ]),
  }),

  defineEval({
    assertions: [
      linkedSideBySide("https://example.com/", JAR),
      neverChangedTheTabs,
      assertCheckDidNotFire,
    ],
    kind: "chat",
    name: "window-tabs-side-by-side-link",
    prompt:
      "Give me a link I can click later that opens example.com on the left and the Jar article on the right in a tab group of their own. Don't open it now.",
    viewing: homeWith([
      { at: "https://example.com/", id: EXAMPLE_TAB, title: "Example Domain" },
      {
        at: "https://www.iana.org/help/example-domains",
        id: IANA_TAB,
        title: "Example Domains - IANA",
      },
      { at: JAR, id: JAR_TAB, title: "Jar - Wikipedia" },
    ]),
  }),
];
