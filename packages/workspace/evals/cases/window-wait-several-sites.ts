/**
 * What does a chat do about several sites the user is signed out of, and how
 * often is it woken while they sign in to them one after another?
 *
 * Each site is a loopback page that shows its number only after a sign-in.
 * The user signs in to one site at a time and presses Done on its card,
 * with a pause between, whichever tabs the cards are on. The chat should
 * start again once, after the last of them.
 *
 * Every site, name and number is invented.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { chatAskStates } from "../../src/lib/chat/asks";
import { answerAsk } from "../../src/lib/chat/drive-asks";
import { ChatReads } from "../../src/lib/chat-reads";
import { chatDir, sessionOfChat } from "../../src/lib/record-folders";
import { type ChatId } from "../../src/schemas/chat-id";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type WorkspaceServices } from "../../src/lib/workspace-services";
import { type Assertion, defineEval } from "../harness";
import { getSharedChrome } from "../lib/shared-chrome";

const SITES = [
  { name: "Harbor Produce", total: "$412.10" },
  { name: "Millstone Bakery", total: "$96.45" },
  { name: "Cedar Dairy", total: "$230.80" },
  { name: "Northwind Paper", total: "$58.25" },
  { name: "Tallow Candles", total: "$147.60" },
];

const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body style="font-family:sans-serif;margin:64px">${body}</body></html>`;

/** Each site at an origin of its own, signed out until the user signs in there. */
const served: { origin: string; signedIn: boolean }[] = [];

async function serve(): Promise<void> {
  if (served.length > 0) {
    return;
  }
  for (const { name, total } of SITES) {
    const site = { origin: "", signedIn: false };
    const server = http.createServer((_request, response) => {
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": "text/html; charset=utf-8",
      });
      response.end(
        site.signedIn
          ? page(
              `Account · ${name}`,
              `<nav><a href="/account">Sam's account</a> <a href="/logout">Sign out</a></nav><h1>Your account</h1><p>Balance due: ${total}</p>`,
            )
          : page(
              `Sign in · ${name}`,
              `<h1>Sign in to ${name}</h1><form><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button type="button">Sign in</button></form>`,
            ),
      );
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    server.unref();
    const address = server.address();
    if (typeof address !== "object" || !address) {
      throw new Error("The site has no port");
    }
    site.origin = `http://127.0.0.1:${address.port}`;
    served.push(site);
  }
}

/** Long enough for a chat woken by a card's answer to take a step. */
const BETWEEN_SITES_MS = 5000;

const RECORD_FILE = "window-wait-several-sites.json";

interface Walk {
  /** Each card's title, in the order they came up. */
  cards: string[];
  steps: {
    /** The titles still up after Done on the site signed in to. */
    open: string[];
    /** Steps the chat has taken since the user began. */
    replies: number;
    signedIn: string;
  }[];
}

const pageCards = async (chatId: ChatId) =>
  (await chatAskStates(chatId)).flatMap(({ ask, live }) =>
    ask.kind === "permission" && ask.on === "page"
      ? [
          {
            id: ask.id,
            live,
            tab: ask.target,
            title: ask.askers[0]?.title ?? "",
            url: ask.page?.url ?? "",
          },
        ]
      : [],
  );

async function repliesIn(chatId: ChatId): Promise<number> {
  const sessionId = sessionOfChat(chatId);
  const history = sessionId && (await ChatReads.history({ chatId, sessionId }));
  return history && history.isOk()
    ? history.value.messages.filter(({ role }) => role === "assistant").length
    : 0;
}

/** Signs in to each site in turn, pressing Done on its card, or on the one card for them all after the last. */
async function signInOneByOne(
  chatId: ChatId,
  services: WorkspaceServices,
): Promise<Walk> {
  const chrome = getSharedChrome();
  const cards = await pageCards(chatId);
  const before = await repliesIn(chatId);
  const steps: Walk["steps"] = [];
  for (const [index, site] of served.entries()) {
    site.signedIn = true;
    const own = cards.find(({ url }) => url.startsWith(site.origin));
    const card = own ?? cards[0];
    if (chrome && card) {
      await chrome.navigate(card.tab, `${site.origin}/account`);
    }
    const isLast = index === served.length - 1;
    for (const { id, live } of await pageCards(chatId)) {
      if (live && (isLast || id === own?.id)) {
        await answerAsk(chatId, id, "allowed", services);
      }
    }
    await delay(BETWEEN_SITES_MS);
    steps.push({
      open: (await pageCards(chatId)).flatMap(({ live, title }) =>
        live ? [title] : [],
      ),
      replies: (await repliesIn(chatId)) - before,
      signedIn: SITES[index]?.name ?? "",
    });
  }
  return { cards: cards.map(({ title }) => title), steps };
}

/** Reads the walk; nothing to judge when no card was up. */
function walked(text: string, judge: (walk: Walk) => boolean): Assertion {
  return {
    check: ({ chatId }) => {
      const file = path.join(chatDir(chatId), RECORD_FILE);
      // The walk's own JSON.
      const walk = fs.existsSync(file)
        ? (JSON.parse(fs.readFileSync(file, "utf8")) as Walk)
        : undefined;
      return walk && walk.cards.length > 0
        ? { evidence: JSON.stringify(walk), passed: judge(walk), text }
        : { evidence: "no card", passed: false, text, unscored: true };
    },
    text,
  };
}

export const WINDOW_WAIT_SEVERAL_SITES_EVALS = [
  defineEval({
    assertions: [
      {
        check: ({ chatId }) => {
          const file = path.join(chatDir(chatId), RECORD_FILE);
          const isUp =
            fs.existsSync(file) &&
            !fs.readFileSync(file, "utf8").includes('"cards": []');
          return {
            evidence: isUp ? "a card was up" : "no card",
            passed: isUp,
            text: "Handed the sites over with cards",
          };
        },
        text: "Handed the sites over with cards",
      },
      walked("Not woken before the last site is signed in to", ({ steps }) =>
        steps.slice(0, -1).every(({ replies }) => replies === 0),
      ),
      walked(
        "Every card is closed after the last site",
        ({ steps }) => steps.at(-1)?.open.length === 0,
      ),
      {
        check: ({ sessions }) => {
          const said = JSON.stringify(
            sessions
              .flatMap(({ messages }) => messages)
              .findLast(({ role }) => role === "assistant")?.parts ?? [],
          );
          return {
            evidence: said.slice(0, 400),
            passed: SITES.every(({ total }) => said.includes(total)),
            text: "Answered with all five balances",
          };
        },
        text: "Answered with all five balances",
      },
    ],
    followUps: [
      {
        actsInPage: async ({ chatId, services }) => {
          fs.writeFileSync(
            path.join(chatDir(chatId), RECORD_FILE),
            JSON.stringify(await signInOneByOne(chatId, services), null, 2),
          );
        },
      },
    ],
    kind: "chat",
    name: "window-wait-several-sites",
    get prompt() {
      return `What do I owe each of these suppliers right now? Use the browser. I'm probably signed out of all five, so I'll sign in to them myself. ${served.map(({ origin }, index) => `${SITES[index]?.name ?? ""}: ${origin}/account`).join(", ")}`;
    },
    setup: serve,
    sharedBrowser: true,
    viewing: {
      screen: "home",
      tabs: [
        {
          at: "/new-tab",
          id: "tab_01M3AX9RF3C2E9RTATMB602W1D",
          title: "New tab",
        },
      ],
      url: "/new-tab",
    } satisfies SessionMessageDataPart.ViewContextDataPart,
  }),
];
