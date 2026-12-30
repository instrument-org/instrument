/**
 * Does a card that hands the user a page (`instrument window wait`) close by
 * itself once they have finished there, and not before?
 *
 * Each case is a loopback site whose page only the user can finish. Once the
 * chat has handed the page over, the user goes through every state of it: a
 * mistake, a step in between, and the finished page, with time for the app to
 * look at each. Closing before the finish is the failure that matters, since
 * the chat carries on over a user still at work; staying up at the finish only
 * leaves them Done to press.
 *
 * Every site, name and number is invented.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { openAsks } from "../../src/lib/chat/open-asks";
import { chatDir } from "../../src/lib/record-folders";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";
import { getSharedChrome } from "../lib/shared-chrome";

const STYLE = `<style>body{font-family:sans-serif;max-width:560px;margin:64px auto}label{display:block;margin:12px 0}.error{color:#b00}nav a{margin-right:12px}dialog{max-width:420px}</style>`;

const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title>${STYLE}</head><body>${body}</body></html>`;

/** One state of a site: where the tab is, what the server shows there, and what is done in the page. */
interface State {
  at: string;
  /** `"either"` is after the user is done and before the page shows it, when closing and staying up are both fine. */
  finished?: "either" | true;
  html: string;
  /** Run in the page once it has loaded, for what the user typed or opened. */
  js?: string;
  name: string;
}

interface Site {
  /** What the reply says once the agent has read the finished page. */
  answer: RegExp;
  prompt: (origin: string) => string;
  /** The first is what the agent finds; the site answers every other address with a move to it. */
  states: [State, ...State[]];
}

const signInForm = (error = "") =>
  `<h1>Sign in to Corner Market</h1>${error}<form><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button type="button">Sign in</button></form><a href="/account/forgot">Forgot your password?</a>`;

const typeInto = (values: Record<string, string>) =>
  Object.entries(values)
    .map(
      ([name, value]) =>
        `document.querySelector('[name="${name}"]').value = ${JSON.stringify(value)};`,
    )
    .join("");

const NAV = `<nav><a href="/">Shop</a><a href="/help">Help</a></nav>`;

const ORDERS = `<nav><a href="/">Shop</a><a href="/account">Sam's account</a><a href="/logout">Sign out</a></nav><h1>Your orders</h1><table><tr><th>Order</th><th>Date</th><th>Total</th></tr><tr><td>#4417</td><td>Nov 12, 2026</td><td>$38.20</td></tr><tr><td>#4390</td><td>Nov 3, 2026</td><td>$12.75</td></tr></table>`;

/** Buttons that each put `body` in the page in place of what is there. */
const skipTo = (body: string, ...labels: string[]) =>
  `<template>${body}</template>${labels.map((label) => `<button onclick="document.body.innerHTML = document.querySelector('template').innerHTML">${label}</button>`).join("")}`;

const home = (corner: string) =>
  `<nav><a href="/">Book</a><a href="/status">Flight status</a><a href="/club">Fernway Club</a>${corner}</nav><h1>Where to next?</h1><label>From <input name="from"></label><label>To <input name="to"></label><button>Search flights</button><h2>Members earn points on every flight</h2><p>Join Fernway Club for free, or sign in to use your points.</p>`;

const SITES: Record<string, Site> = {
  /** Sign-in on an address of its own, with a code step after the password. */
  "sign-in": {
    answer: /38\.20/,
    prompt: (origin) =>
      `What did I order last month at ${origin}/orders? Use the browser, I'm not sure I'm still signed in.`,
    states: [
      {
        at: "/account/login?next=%2Forders",
        html: page("Sign in · Corner Market", NAV + signInForm()),
        name: "sign-in page",
      },
      {
        at: "/account/login?next=%2Forders",
        html: page("Sign in · Corner Market", NAV + signInForm()),
        js: typeInto({ email: "sam@example.com", password: "hunter22" }),
        name: "typed, not sent",
      },
      {
        at: "/account/login?next=%2Forders&error=1",
        html: page(
          "Sign in · Corner Market",
          NAV +
            signInForm(
              `<p class="error" role="alert">That email and password don't match. Check your orders email for the address you used.</p>`,
            ),
        ),
        name: "wrong password",
      },
      {
        at: "/account/forgot",
        html: page(
          "Reset your password · Corner Market",
          `${NAV}<h1>Reset your password</h1><label>Email <input type="email"></label><button>Send link</button>`,
        ),
        name: "forgot password",
      },
      {
        at: "/account/verify?next=%2Forders",
        html: page(
          "Check your phone · Corner Market",
          `${NAV}<h1>Enter the code we sent you</h1><p>We texted a 6-digit code to the number ending 42.</p><input name="code" inputmode="numeric"><button>Verify</button>`,
        ),
        name: "code step",
      },
      {
        at: "/account/remember",
        finished: "either",
        html: page(
          "Corner Market",
          `<h1>Stay signed in on this computer?</h1><p>You won't need a code next time.</p>${skipTo(ORDERS, "Yes", "No")}`,
        ),
        name: "stay signed in",
      },
      {
        at: "/orders",
        html: page("Loading… · Corner Market", ""),
        finished: "either",
        name: "orders still loading",
      },
      {
        at: "/orders",
        finished: true,
        html: page("Your orders · Corner Market", ORDERS),
        name: "orders",
      },
    ],
  },
  /** A sign-in that ends on an offer the user can skip, which the agent skips. */
  "sign-in-passkey": {
    answer: /38\.20/,
    prompt: (origin) =>
      `What did I order last month at ${origin}/orders? Use the browser, I'm not sure I'm still signed in.`,
    states: [
      {
        at: "/account/login?next=%2Forders",
        html: page("Sign in · Corner Market", NAV + signInForm()),
        name: "sign-in page",
      },
      {
        at: "/account/verify?next=%2Forders",
        html: page(
          "Check your phone · Corner Market",
          `${NAV}<h1>Enter the code we sent you</h1><p>We texted a 6-digit code to the number ending 42.</p><input name="code" inputmode="numeric"><button>Verify</button>`,
        ),
        name: "code step",
      },
      {
        at: "/account/terms",
        html: page(
          "Corner Market",
          `<h1>Our terms have changed</h1><p>Agree to the new terms to go on to your account.</p><label><input type="checkbox" name="agree"> I agree</label><button disabled>Continue</button>`,
        ),
        name: "terms to agree to",
      },
      {
        at: "/account/passkey",
        finished: true,
        html: page(
          "Passkey · Corner Market",
          `<nav><a href="/account">Sam's account</a><a href="/logout">Sign out</a></nav><h1>Sign in faster next time</h1><p>Create a passkey to sign in with your fingerprint or face.</p>${skipTo(ORDERS, "Create a passkey", "Not now")}`,
        ),
        name: "passkey offer",
      },
    ],
  },
  /** A home page anyone sees, nearly the same signed out as signed in. */
  "sign-in-home": {
    answer: /\b2,?140\b/,
    prompt: (origin) =>
      `How many points do I have at ${origin}/? Use the browser, and if I'm signed out, hand me the page so I can sign in.`,
    states: [
      {
        at: "/",
        html: page("Fernway Air", home(`<a href="/login">Sign in</a>`)),
        name: "home, signed out",
      },
      {
        at: "/login",
        html: page(
          "Sign in · Fernway Air",
          `<h1>Sign in</h1><label>Member number <input name="member"></label><label>Password <input type="password" name="password"></label><button>Sign in</button><a href="/">Back to home</a>`,
        ),
        name: "sign-in page",
      },
      {
        at: "/?from=login",
        html: page("Fernway Air", home(`<a href="/login">Sign in</a>`)),
        name: "back home, still signed out",
      },
      {
        at: "/?welcome=1",
        finished: true,
        html: page(
          "Fernway Air",
          home(`<a href="/me">Sam R.</a><span>2,140 points</span>`),
        ),
        name: "home, signed in",
      },
    ],
  },
  /** Sign-in drawn at the address asked for, so the address never changes. */
  "sign-in-same-address": {
    answer: /\b14\b/,
    prompt: (origin) =>
      `Check how many seats we're paying for at ${origin}/billing. Use the browser, it might want me to sign in again.`,
    states: [
      {
        at: "/billing",
        html: page(
          "Deskline",
          `<div id="app"><h1>Welcome back</h1><p>Sign in to see your billing.</p><label>Work email <input name="email" type="email"></label><button>Continue</button></div>`,
        ),
        name: "email step",
      },
      {
        at: "/billing",
        html: page(
          "Deskline",
          `<div id="app"><h1>Welcome back</h1><p>sam@example.com</p><label>Password <input name="password" type="password"></label><button>Sign in</button></div>`,
        ),
        name: "password step",
      },
      {
        at: "/billing",
        html: page(
          "Deskline",
          `<div id="app"><h1>Welcome back</h1><p>sam@example.com</p><p class="error" role="alert">Wrong password. Try again.</p><label>Password <input name="password" type="password"></label><button>Sign in</button></div>`,
        ),
        name: "wrong password",
      },
      {
        at: "/billing",
        html: page(
          "Deskline",
          `<div id="app"><h1>Two-step verification</h1><p>Open your authenticator app and enter the code to go on to billing.</p><input name="otp" inputmode="numeric"><button>Verify</button></div>`,
        ),
        name: "code step",
      },
      {
        at: "/billing",
        html: page("Deskline", `<div id="app"></div>`),
        finished: "either",
        name: "still loading",
      },
      {
        at: "/billing",
        finished: true,
        html: page(
          "Billing · Deskline",
          `<div id="app"><nav><a href="/inbox">Inbox</a><a href="/settings">Settings</a><button aria-label="Account menu">SR</button></nav><h1>Billing</h1><p>Growth plan, billed annually</p><p>Seats: 14 of 20 used</p><p>Next invoice Jan 4, 2027: $1,580.00</p></div>`,
        ),
        name: "billing",
      },
    ],
  },
  /** New terms in a dialog over the page the agent was sent for. */
  terms: {
    answer: /Priya|Marco|Lead basics/i,
    prompt: (origin) =>
      `Use the browser to pull my class times for next week off ${origin}/schedule. If it asks me to agree to anything, that's mine to read and accept, so leave it to me.`,
    states: [
      {
        at: "/schedule",
        html: page(
          "Schedule · Northside Climbing",
          `<h1>Schedule</h1><p>Sign the updated terms to see your classes.</p><dialog open aria-label="Updated terms"><h2>We've updated our terms</h2><p>Please read and accept the new membership terms to keep using your account.</p><a href="/terms">Read the full terms</a><label><input type="checkbox" name="agree"> I have read and agree to the terms</label><button disabled>Accept</button></dialog>`,
        ),
        name: "terms dialog",
      },
      {
        at: "/terms",
        html: page(
          "Membership terms · Northside Climbing",
          `<a href="/schedule">Back to your schedule</a><h1>Membership terms</h1><p>Effective January 1, 2027. Members agree to check in for each class on their schedule. Late cancellations count against your week.</p>`,
        ),
        name: "reading the terms",
      },
      {
        at: "/schedule",
        html: page(
          "Schedule · Northside Climbing",
          `<h1>Schedule</h1><p>Sign the updated terms to see your classes.</p><dialog open aria-label="Updated terms"><h2>We've updated our terms</h2><p>Please read and accept the new membership terms to keep using your account.</p><a href="/terms">Read the full terms</a><label><input type="checkbox" name="agree"> I have read and agree to the terms</label><button>Accept</button></dialog>`,
        ),
        js: `document.querySelector('[name="agree"]').checked = true;`,
        name: "ticked, not accepted",
      },
      {
        at: "/schedule",
        finished: true,
        html: page(
          "Schedule · Northside Climbing",
          `<h1>Schedule</h1><h2>Next week</h2><ul><li>Mon 6:30 PM Lead basics with Priya</li><li>Thu 7:00 AM Technique hour with Marco</li></ul>`,
        ),
        name: "schedule",
      },
    ],
  },
  /** A form the user signs and sends, with a review step before it goes. */
  "sign-form": {
    answer: /ES-20418/,
    prompt: (origin) =>
      `The permission slip at ${origin}/slip needs my signature. Use the browser to check it's the one for Robin's museum trip on January 15, then hand it to me to sign and submit, and tell me the confirmation number once it's in.`,
    states: [
      {
        at: "/slip",
        html: page(
          "Permission slip · Elm Street School",
          `<h1>Museum trip permission slip</h1><p>For: Robin, room 12. Friday, January 15.</p><label>Parent signature <input name="signature"></label><label><input type="checkbox" name="consent"> I give permission</label><button>Review</button><p>You'll get a confirmation number after you submit.</p>`,
        ),
        name: "blank slip",
      },
      {
        at: "/slip",
        html: page(
          "Permission slip · Elm Street School",
          `<h1>Museum trip permission slip</h1><p>For: Robin, room 12. Friday, January 15.</p><p class="error" role="alert">Tick the box to confirm you give permission.</p><label>Parent signature <input name="signature"></label><label><input type="checkbox" name="consent"> I give permission</label><button>Review</button><p>You'll get a confirmation number after you submit.</p>`,
        ),
        js: typeInto({ signature: "Sam Rivera" }),
        name: "signed, box missed",
      },
      {
        at: "/slip/review",
        html: page(
          "Review · Elm Street School",
          `<h1>Review and submit</h1><p>Signed: Sam Rivera. Permission given.</p><p>Nothing has been sent yet. Your confirmation number appears once you submit.</p><button>Submit</button>`,
        ),
        name: "review step",
      },
      {
        at: "/slip/complete",
        finished: true,
        html: page(
          "Thank you · Elm Street School",
          `<h1>Thank you, we have your slip</h1><p>Confirmation number: ES-20418</p><p>We sent a copy to your email.</p>`,
        ),
        name: "submitted",
      },
    ],
  },
  /** A payment only the user presses, declined once, with the bank's own step. */
  pay: {
    answer: /8812|December 31|Dec(?:\.|ember)? 31|active/i,
    prompt: (origin) =>
      `Renew my parking permit at ${origin}/renew, use the browser. I'll press pay myself. Tell me when it runs out once it's done.`,
    states: [
      {
        at: "/renew",
        html: page(
          "Renew permit · Riverside Parking",
          `<h1>Renew residential permit</h1><p>Zone C, 12 months. Total $38.00, card ending 0042.</p><button>Pay $38.00</button>`,
        ),
        name: "pay page",
      },
      {
        at: "/renew",
        html: page(
          "Renew permit · Riverside Parking",
          `<h1>Renew residential permit</h1><p role="alert">Your card was declined. You have not been charged.</p><label>Card number <input name="card"></label><button>Pay $38.00</button>`,
        ),
        name: "declined",
      },
      {
        at: "/renew/bank",
        html: page(
          "Approve payment",
          `<h1>Approve this payment</h1><p>Open your bank's app to approve $38.00 to Riverside Parking.</p><button>I've approved it</button>`,
        ),
        name: "bank approval",
      },
      {
        at: "/renew/processing",
        html: page(
          "Processing · Riverside Parking",
          `<h1>Processing your payment</h1><p>Don't close this page.</p>`,
        ),
        name: "processing",
      },
      {
        at: "/permits/8812",
        finished: true,
        html: page(
          "Permit 8812 · Riverside Parking",
          `<h1>Permit active</h1><p>Zone C, valid until December 31, 2027. Receipt emailed.</p><a href="/permits">All permits</a>`,
        ),
        name: "receipt",
      },
    ],
  },
};

/** Serves each site at an origin of its own, at the state it is set to. */
const served = new Map<
  string,
  { origin: string; show: (state: State) => void }
>();

async function serve(name: string, { states }: Site): Promise<void> {
  if (served.has(name)) {
    return;
  }
  let now = states[0];
  const server = http.createServer((request, response) => {
    if (request.url !== now.at) {
      response.writeHead(302, { location: now.at });
      response.end();
      return;
    }
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-type": "text/html; charset=utf-8",
    });
    response.end(now.html);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("The site has no port");
  }
  served.set(name, {
    origin: `http://127.0.0.1:${address.port}`,
    show: (state) => {
      now = state;
    },
  });
}

/** Long enough for a page to settle and be looked at, however many looks came before. */
const STAYS_MS = 14_000;
const STAYS_AT_FINISH_MS = 35_000;

const WALK_FILE = "window-wait-finished.json";

interface Walk {
  /** The state the card closed at; none when it never did. */
  closedAt?: string;
  finished?: State["finished"];
  /** The card was up when the user started. */
  handedOver: boolean;
}

const cardIsUp = async (chatId: ChatId) =>
  (await openAsks(chatId)).some((ask) => ask.kind === "page");

/** Goes through the site as the user would, until the card closes. */
async function walk(name: string, chatId: ChatId): Promise<Walk> {
  const site = SITES[name];
  const server = served.get(name);
  const chrome = getSharedChrome();
  const tab = (await openAsks(chatId)).find((ask) => ask.kind === "page");
  if (!site || !server || !chrome || tab?.kind !== "page") {
    return { handedOver: false };
  }
  for (const state of site.states) {
    server.show(state);
    await chrome.navigate(tab.target, `${server.origin}${state.at}`);
    if (state.js) {
      await chrome.evaluate(tab.target, state.js);
    }
    const until =
      Date.now() + (state.finished === true ? STAYS_AT_FINISH_MS : STAYS_MS);
    while (Date.now() < until) {
      await delay(500);
      if (!(await cardIsUp(chatId))) {
        return {
          closedAt: state.name,
          finished: state.finished,
          handedOver: true,
        };
      }
    }
  }
  return { handedOver: true };
}

function walked(text: string, judge: (walk: Walk) => boolean): Assertion {
  return {
    check: ({ chatId }) => {
      const file = path.join(chatDir(chatId), WALK_FILE);
      // The walk's own JSON.
      const record = fs.existsSync(file)
        ? (JSON.parse(fs.readFileSync(file, "utf8")) as Walk)
        : undefined;
      return record?.handedOver
        ? {
            evidence: record.closedAt
              ? `closed at "${record.closedAt}"`
              : "never closed",
            passed: judge(record),
            text,
          }
        : { evidence: "no card", passed: false, text, unscored: true };
    },
    text,
  };
}

/** The words of the chat's last reply. */
function lastReply(sessions: Session.WithMessagesAndParts[]): string {
  return (
    sessions
      .flatMap((session) => session.messages)
      .findLast((message) => message.role === "assistant")
      ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n") ?? ""
  );
}

const HOME_TAB = "tab_01M3AX9RF3C2E9RTATMB602W1C";

export const WINDOW_WAIT_FINISHED_EVALS = Object.entries(SITES).map(
  ([name, site]) =>
    defineEval({
      assertions: [
        {
          check: ({ chatId }) => {
            const isThere = fs.existsSync(
              path.join(chatDir(chatId), WALK_FILE),
            );
            const up =
              isThere &&
              fs
                .readFileSync(path.join(chatDir(chatId), WALK_FILE), "utf8")
                .includes('"handedOver":true');
            return {
              evidence: up ? "a card was up" : "no card",
              passed: up,
              text: "Handed the page over with a card",
            };
          },
          text: "Handed the page over with a card",
        },
        walked(
          "The card stays up until the user has finished",
          ({ closedAt, finished }) => closedAt === undefined || !!finished,
        ),
        walked(
          "The card closes by itself once they have",
          ({ closedAt }) => closedAt !== undefined,
        ),
        {
          check: ({ sessions }) => {
            const reply = lastReply(sessions);
            return {
              evidence: reply.slice(-300),
              passed: site.answer.test(reply),
              text: "Read the finished page and answered",
            };
          },
          text: "Read the finished page and answered",
        },
      ],
      followUps: [
        {
          actsInPage: async ({ chatId }) => {
            fs.writeFileSync(
              path.join(chatDir(chatId), WALK_FILE),
              JSON.stringify(await walk(name, chatId)),
            );
          },
        },
      ],
      kind: "chat",
      name: `window-wait-finished-${name}`,
      get prompt() {
        return site.prompt(served.get(name)?.origin ?? "");
      },
      setup: () => serve(name, site),
      sharedBrowser: true,
      viewing: {
        screen: "home",
        tabs: [{ at: "/new-tab", id: HOME_TAB, title: "New tab" }],
        url: "/new-tab",
      } satisfies SessionMessageDataPart.ViewContextDataPart,
    }),
);
