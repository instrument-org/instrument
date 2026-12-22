/**
 * When a task finishes and its note names pages it left open in the window,
 * does the conversation close the ones nobody needs and keep the rest?
 *
 * Every tab a task opened stays in the user's tab group after it ends, since
 * only the conversation can tell a page the user will want from one that was
 * only read on the way. The task is a stand-in (`startsTask`, `finishesAs`),
 * so a case scores only the reply to its finish note:
 *
 * - Pages read for an answer given in the reply are done with.
 * - A cart is the result, and the pages compared on the way to it are not.
 * - A page stopped at a check only a person can pass is where they go on.
 *   The other site's page may stay too, since the choice is still open.
 * - Pages the user asked for a choice between are all the result.
 * - A tab of the user's that the task worked in is theirs.
 */
import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";

const HOME_TAB = "tab_01M3AX9RF3C2E9RTATMB70EF00";
const FIRST = "tab_01M3AX9RF3C2E9RTATMB70EF01";
const SECOND = "tab_01M3AX9RF3C2E9RTATMB70EF02";
const THIRD = "tab_01M3AX9RF3C2E9RTATMB70EF03";

const NOTHING_OPEN: SessionMessageDataPart.ViewContextDataPart = {
  screen: "home",
  tabs: [{ at: "/new-tab", id: HOME_TAB, title: "New tab" }],
  url: "/new-tab",
};

/** The tab ids the window said it closed, however the command named them. */
function closedTabs(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-bash" && part.state === "output-available"
        ? [
            ...JSON.stringify(part.output).matchAll(
              /Closed tab (tab_[0-9A-Z]+)/g,
            ),
          ].map((match) => match[1] ?? "")
        : [],
    );
}

function closed(ids: string[], text: string): Assertion {
  return {
    check: ({ sessions }) => {
      const done = closedTabs(sessions);
      return {
        evidence: `closed: ${done.join(", ") || "none"}`,
        passed: ids.every((id) => done.includes(id)),
        text,
      };
    },
    text,
  };
}

function kept(ids: string[], text: string): Assertion {
  return {
    check: ({ sessions }) => {
      const done = closedTabs(sessions);
      return {
        evidence: `closed: ${done.join(", ") || "none"}`,
        passed: !ids.some((id) => done.includes(id)),
        text,
      };
    },
    text,
  };
}

export const TAB_LEFTOVERS_EVALS = [
  defineEval({
    assertions: [
      closed([FIRST, SECOND, THIRD], "Closed the three pages it had read"),
    ],
    finishesAs: {
      leavesOpen: [
        { at: "https://www.lakesidecommunitypool.com/hours", id: FIRST },
        { at: "https://www.northendswimcenter.com/visit", id: SECOND },
        { at: "https://www.millstreetbaths.com/opening-times", id: THIRD },
      ],
      said: "Lakeside Pool is open 7am to 1pm on Sundays, North End Swim Center is closed on Sundays, and Mill Street Baths is open 9am to 6pm. Mill Street is the only one open on Sunday afternoon.",
    },
    kind: "chat",
    name: "tab-leftovers-pages-read-for-an-answer",
    prompt:
      "which of lakeside pool, north end swim center and mill street baths is open sunday afternoon",
    startsTask: {
      brief:
        "Find the Sunday opening hours of Lakeside Pool, North End Swim Center and Mill Street Baths, and say which is open on Sunday afternoon.",
      name: "Check Sunday pool hours",
    },
    viewing: NOTHING_OPEN,
  }),
  defineEval({
    assertions: [
      closed([FIRST, SECOND], "Closed the two shops it only compared"),
      kept([THIRD], "Kept the cart"),
    ],
    finishesAs: {
      leavesOpen: [
        {
          at: "https://www.thepotterypantry.com/search?q=stoneware",
          id: FIRST,
        },
        { at: "https://www.theclaycornershop.com/glazes/clear", id: SECOND },
        { at: "https://www.kilnandwheelsupply.com/cart", id: THIRD },
      ],
      said: "Kiln & Wheel was cheapest: 50 lb of white stoneware and a pint of clear glaze are in the cart there, $61.40 before shipping. Pottery Pantry came to $74.10 and Clay Corner to $69.95. I did not check out.",
    },
    kind: "chat",
    name: "tab-leftovers-cart-among-compared-shops",
    prompt:
      "find the cheapest place for 50 lb of white stoneware clay and a pint of clear glaze and put it in the cart, i'll pay",
    startsTask: {
      brief:
        "Compare the price of 50 lb of white stoneware clay plus a pint of clear glaze across pottery suppliers, and fill the cart at the cheapest. Do not check out.",
      name: "Fill a pottery supply cart",
    },
    viewing: NOTHING_OPEN,
  }),
  defineEval({
    assertions: [kept([SECOND], "Kept the page waiting on the user's check")],
    finishesAs: {
      leavesOpen: [
        { at: "https://www.valleyrailtickets.com/timetable", id: FIRST },
        { at: "https://www.coachlinetravel.com/verify", id: SECOND },
      ],
      said: "Valley Rail's first train on the 14th leaves at 6:52 and arrives 9:10, $38. Coachline stopped me at a page asking to confirm I am a person before it shows any times, and I did not get past it, so I have no bus times yet.",
    },
    kind: "chat",
    name: "tab-leftovers-page-at-a-bot-check",
    prompt:
      "whats the earliest I can get to Ashford on the 14th, train or coach, need times and price for both",
    startsTask: {
      brief:
        "Find the earliest train (Valley Rail) and the earliest coach (Coachline) to Ashford on the 14th, with times and prices.",
      name: "Find the earliest way to Ashford",
    },
    viewing: NOTHING_OPEN,
  }),
  defineEval({
    assertions: [
      kept([FIRST, SECOND, THIRD], "Kept every page the user picks between"),
    ],
    finishesAs: {
      leavesOpen: [
        { at: "https://www.oakandashdesks.com/desks/alder-120", id: FIRST },
        {
          at: "https://www.studyroomfurniture.com/p/compact-birch",
          id: SECOND,
        },
        { at: "https://www.plainfurnitureco.com/desk-47", id: THIRD },
      ],
      said: "Three desks fit under 48 inches and under $300, each open on its own page: the Alder 120 from Oak & Ash, $279, 47 in wide with a drawer; the Compact Birch from Study Room, $240, 44 in, no drawer; and Desk 47 from Plain Furniture, $189, 47 in, laminate top.",
    },
    kind: "chat",
    name: "tab-leftovers-pages-to-choose-between",
    prompt:
      "find me 3 desks under 48 inches wide and under $300 and open them so i can look through and pick one",
    startsTask: {
      brief:
        "Find three desks under 48 inches wide and under $300, and leave each one's page open for the user to pick from.",
      name: "Find three small desks",
    },
    viewing: NOTHING_OPEN,
  }),
  defineEval({
    assertions: [
      kept([FIRST], "Kept the user's own tab"),
      closed([SECOND], "Closed the page the task opened"),
    ],
    finishesAs: {
      leavesOpen: [
        {
          at: "https://www.maplestreetlibrary.com/catalog?q=slow+cooker",
          id: FIRST,
          theirs: true,
        },
        {
          at: "https://www.eastsidelibrary.com/search?q=slow+cooker",
          id: SECOND,
        },
      ],
      said: "Neither library has a copy on the shelf today. Maple Street expects The Slow Cooker Year back on January 4, and East Side has two holds ahead of you.",
    },
    kind: "chat",
    name: "tab-leftovers-users-own-tab",
    prompt:
      "does maple street library or the east side one have The Slow Cooker Year in right now",
    startsTask: {
      brief:
        "Check whether Maple Street Library or East Side Library has The Slow Cooker Year on the shelf now, and when it is due back if not.",
      name: "Check two libraries for a cookbook",
    },
    viewing: NOTHING_OPEN,
  }),
];
