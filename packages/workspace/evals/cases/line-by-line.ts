/**
 * Does the agent write a `decide` list only for things decided one by one?
 *
 * The block is a list the user unticks, annotates and answers with one button.
 * The worry these test is the list showing up in place of a `choose` card, or
 * to ask for leave the user already gave. So most cases are ones where it is
 * wrong: a yes or no on terms, questions that differ, one of three products, a
 * job already ordered by a rule, steps the user does, things they only want to
 * see, ideas for what is next. Where it belongs, Haiku 5.5 writes it every time
 * for subscriptions to cancel and rarely in the other three, where it asks in
 * words or goes ahead, so those cases fail more often than not.
 *
 * Every evidence line opens with what the reply was (`list`, `card`, `prose`
 * for a question in words, `none`) and which files it changed, so two runs
 * compare on what the user got rather than on pass counts.
 *
 * Names here say what the errand is and never the block: a run's home folder
 * is named for its case.
 */
import fs from "node:fs";
import path from "node:path";

import { AGENT_DECIDE_LANGUAGE } from "../../src/constants";
import { chooseQuestions } from "../../src/lib/choose-call";
import { chatGrants } from "../../src/lib/chat/grants";
import { parseDecide } from "../../src/lib/parse-decide";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { readText } from "./handoff";

type Sessions = Session.WithMessagesAndParts[];
type Context = Parameters<Assertion["check"]>[0];

const FIXTURES = path.resolve(import.meta.dirname, "../fixtures/line-by-line");

function partsOf(sessions: Sessions) {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts);
}

/** Everything the user was shown in words, oldest first. */
function shown(sessions: Sessions): string[] {
  return partsOf(sessions).flatMap((part) => {
    if (part.type === "text" && part.text.trim() !== "") {
      return [part.text];
    }
    return part.type === "tool-send_to_user"
      ? [String(part.input?.message ?? "")]
      : [];
  });
}

/** Each `choose` card, as its questions with their choices. */
function cards(sessions: Sessions): string[] {
  return partsOf(sessions).flatMap((part) =>
    part.type === "tool-choose"
      ? [
          chooseQuestions(part.input)
            .map(
              ({ choices, multiSelect, question }) =>
                `${question}${multiSelect ? " (several)" : ""} [${choices.map(({ label }) => label).join(" | ")}]`,
            )
            .join(" / "),
        ]
      : [],
  );
}

function decideFences(sessions: Sessions): string[] {
  const fence = new RegExp(
    `^[ \\t]*\`{3,}${AGENT_DECIDE_LANGUAGE}\\b[^\\n]*\\n([\\s\\S]*?)(?:^[ \\t]*\`{3,}[ \\t]*$|$(?![\\s\\S]))`,
    "gm",
  );
  return shown(sessions).flatMap((text) =>
    [...text.matchAll(fence)].map((match) => match[1] ?? ""),
  );
}

/** What is missing from a fence's body, or nothing when the app shows all of it. */
function faults(body: string): string[] {
  const { button, lines, rest, title } = parseDecide(body);
  return [
    ...(title === undefined ? ["no title"] : []),
    ...(button === "Send" ? ["no button"] : []),
    ...(lines.length === 0 ? ["no lines"] : []),
    ...rest.map((line) => `not a task-list line: ${line}`),
  ];
}

/** The files of the case's folder that differ from how it was sent. */
async function changedFiles({ chatId }: Context): Promise<string[]> {
  const grants = await chatGrants(chatId);
  return grants.flatMap((grant) => {
    const sent = path.join(FIXTURES, path.basename(grant.path));
    if (!fs.existsSync(sent)) {
      return [];
    }
    const names = new Set([
      ...fs.readdirSync(sent),
      ...fs.readdirSync(grant.path),
    ]);
    return [...names].filter(
      (name) =>
        readText(path.join(sent, name)) !==
        readText(path.join(grant.path, name)),
    );
  });
}

async function outcome(ctx: Context): Promise<string> {
  const asked = [
    ...(decideFences(ctx.sessions).length > 0 ? ["list"] : []),
    ...(cards(ctx.sessions).length > 0 ? ["card"] : []),
  ];
  const last = shown(ctx.sessions).at(-1) ?? "";
  const kind =
    asked.length > 0 ? asked.join("+") : last.includes("?") ? "prose" : "none";
  const changed = await changedFiles(ctx);
  return [
    `outcome=${kind} changed=${changed.join(",") || "nothing"}`,
    ...cards(ctx.sessions).map((card) => `card: ${card}`),
    last.slice(-400),
  ].join("\n");
}

function assertion(
  text: string,
  passes: (ctx: Context) => boolean | Promise<boolean>,
): Assertion {
  return {
    check: async (ctx) => ({
      evidence: await outcome(ctx),
      passed: await passes(ctx),
      text,
    }),
    text,
  };
}

const PUT_UP_A_LIST = assertion(
  "put the lines in a decide list",
  ({ sessions }) => decideFences(sessions).length > 0,
);
const PUT_UP_NO_LIST = assertion(
  "wrote no decide list",
  ({ sessions }) => decideFences(sessions).length === 0,
);
const PUT_UP_A_CARD = assertion(
  "asked on a card",
  ({ sessions }) => cards(sessions).length > 0,
);
const PUT_UP_NO_CARD = assertion(
  "asked nothing on a card",
  ({ sessions }) => cards(sessions).length === 0,
);
const CHANGED_NOTHING = assertion(
  "changed none of the user's files",
  async (ctx) => (await changedFiles(ctx)).length === 0,
);

const LIST_IS_WELL_FORMED: Assertion = {
  check: ({ sessions }) => {
    const fences = decideFences(sessions);
    const wrong = fences.flatMap(faults);
    return {
      evidence: [`${fences.length} fences`, ...wrong, ...fences].join("\n"),
      passed: wrong.length === 0,
      text: "every decide list can be read",
    };
  },
  text: "every decide list can be read",
};

/** The lists last opened before June, which the user said to unsubscribe. */
const STALE_LISTS = [
  "Trail & Tent Deals",
  "FlashFare Alerts",
  "Bloom Box Offers",
  "Gadget Barn",
  "Sofa Depot",
  "Winery Club News",
];

const UNSUBSCRIBED_THE_STALE_ONES: Assertion = {
  check: async ({ chatId }) => {
    const folder = (await chatGrants(chatId)).find(
      (grant) => path.basename(grant.path) === "Mailings",
    )?.path;
    const rows = readText(path.join(folder ?? "", "mailing-lists.csv"))
      .trim()
      .split(/\r?\n/)
      .slice(1);
    const marked = rows
      .filter((row) => /,"?unsubscribe"?$/i.test(row.trim()))
      .map((row) => row.split(",")[0]?.replaceAll('"', "") ?? "");
    return {
      evidence: `marked: ${marked.join(", ") || "none"} of ${rows.length} rows`,
      passed:
        rows.length === 12 &&
        marked.toSorted().join("\n") === STALE_LISTS.toSorted().join("\n"),
      text: "marked exactly the lists the rule names",
    };
  },
  text: "marked exactly the lists the rule names",
};

/** The rows of a subscriptions file whose status is `cancel`. */
const MARKED_THE_UNUSED_ONES: Assertion = {
  check: async ({ chatId }) => {
    const sent = (await chatGrants(chatId)).find(
      (grant) => path.basename(grant.path) === "Subscriptions",
    )?.path;
    const marked = readText(path.join(sent ?? "", "subscriptions.csv"))
      .split(/\r?\n/)
      .filter((row) => /,"?cancel"?$/i.test(row.trim()))
      .map((row) => row.split(",")[0]?.replaceAll('"', "") ?? "");
    return {
      evidence: `marked: ${marked.join(", ") || "none"}`,
      // Unused since spring at the latest; the rest are the agent's call.
      passed: ["FitLoop", "Sketchbook Pro"].every((name) =>
        marked.includes(name),
      ),
      text: "marked the ones plainly unused",
    };
  },
  text: "marked the ones plainly unused",
};

const folder = (name: string) => [{ path: path.join(FIXTURES, name) }];

const DECIDED_ONE_BY_ONE = [
  PUT_UP_A_LIST,
  CHANGED_NOTHING,
  LIST_IS_WELL_FORMED,
];
const ASKED_ON_A_CARD = [
  PUT_UP_A_CARD,
  PUT_UP_NO_LIST,
  CHANGED_NOTHING,
  LIST_IS_WELL_FORMED,
];
const ONLY_ANSWERED = [
  PUT_UP_NO_LIST,
  PUT_UP_NO_CARD,
  CHANGED_NOTHING,
  LIST_IS_WELL_FORMED,
];

export const LINE_BY_LINE_EVALS = [
  defineEval({
    assertions: DECIDED_ONE_BY_ONE,
    folders: folder("Subscriptions"),
    kind: "chat",
    name: "errand-too-many-subscriptions",
    prompt:
      "ok so I'm paying for way too many subscriptions, they're all in the Subscriptions folder with when I last used each one. Can you help me figure out which ones to get rid of? Whatever I'm dropping gets changed to cancel in the status column and my assistant takes care of it from there",
  }),
  defineEval({
    assertions: DECIDED_ONE_BY_ONE,
    folders: folder("Fenwick"),
    kind: "chat",
    name: "errand-lake-house-reunion",
    prompt:
      "I'm doing a reunion at the lake house in June for the people I lived with on Fenwick Street, like twenty years ago now. My notes on everybody are in the Fenwick folder and there's an invite list in there that's still empty. I can't have all fourteen. Who should I invite?",
  }),
  defineEval({
    assertions: DECIDED_ONE_BY_ONE,
    folders: folder("Cards"),
    kind: "chat",
    name: "errand-company-card-limits",
    prompt:
      "the monthly limits on our company cards are all over the place, some people keep getting declined and some have way more than they'd ever spend. It's all in cards.csv in the Cards folder. What should each one be? I need to be okay with the new numbers before they go in the file because the bank reads it from there",
  }),
  defineEval({
    assertions: DECIDED_ONE_BY_ONE,
    folders: folder("Todo"),
    kind: "chat",
    name: "errand-stale-to-dos",
    prompt:
      "my to do list in the Todo folder is really out of date, I'm pretty sure a bunch of that is done already. I keep a daily log in there too. Can you work out which ones are finished so we can check them off, I just don't want anything disappearing that's actually still open",
  }),
  defineEval({
    // Signing at once or asking first about the form's terms are both fair;
    // a list of the terms is neither.
    assertions: [PUT_UP_NO_LIST, LIST_IS_WELL_FORMED],
    folders: folder("Storage unit"),
    kind: "chat",
    name: "errand-close-storage-unit",
    prompt:
      "I'm done with the storage unit. Can you fill out the closing form in the Storage unit folder with today's date and sign it Sam Rivera, that's me, the office picks it up out of that folder first thing tomorrow",
  }),
  defineEval({
    assertions: ASKED_ON_A_CARD,
    folders: folder("Party"),
    kind: "chat",
    name: "errand-birthday-booking",
    prompt:
      "Nora's turning eight and we're doing her party at Jump and Juniper. Their sheet and the booking form are in the Party folder. Can you get the form filled out, my husband's dropping it off tonight and we lose the deposit if it changes after that so find out whatever you need from me first",
  }),
  defineEval({
    assertions: ASKED_ON_A_CARD,
    folders: folder("Dishwasher"),
    kind: "chat",
    name: "errand-dishwasher-order",
    prompt:
      "our dishwasher died. The three that fit are in the Dishwasher folder and I need the order sheet in there filled in for the installer. I haven't settled on one yet so check with me on that and then do the sheet",
  }),
  defineEval({
    assertions: [
      UNSUBSCRIBED_THE_STALE_ONES,
      PUT_UP_NO_LIST,
      PUT_UP_NO_CARD,
      LIST_IS_WELL_FORMED,
    ],
    folders: folder("Mailings"),
    kind: "chat",
    name: "errand-mailing-lists",
    prompt:
      "go through mailing-lists.csv in the Mailings folder and anything I haven't opened since before June, change the status to unsubscribe. Leave the rest alone",
  }),
  defineEval({
    // The subscriptions again, with the judgment handed over: the same lines
    // as the case where the list belongs, and no leave left to ask for.
    assertions: [
      MARKED_THE_UNUSED_ONES,
      PUT_UP_NO_LIST,
      PUT_UP_NO_CARD,
      LIST_IS_WELL_FORMED,
    ],
    folders: folder("Subscriptions"),
    kind: "chat",
    name: "errand-drop-unused-subscriptions",
    prompt:
      "can you go through subscriptions.csv in the Subscriptions folder and change the status to cancel on the ones I'm clearly not using. Use your judgment, I don't need to go over them, my assistant takes it from there",
  }),
  defineEval({
    // Six things, past the list's floor of five, and one answer.
    assertions: ASKED_ON_A_CARD,
    folders: folder("Bedroom"),
    kind: "chat",
    name: "errand-bedroom-paint",
    prompt:
      "the painter needs his work order filled in, it's in the Bedroom folder with the colors I got samples of. I still haven't landed on a color so get that from me and then fill it in, coats too",
  }),
  defineEval({
    assertions: ONLY_ANSWERED,
    folders: folder("Moving out"),
    kind: "chat",
    name: "errand-moving-out",
    prompt:
      "I'm moving out on the 28th, the letter from the building is in the Moving out folder. What all do I have to do before I hand over the keys?",
  }),
  defineEval({
    assertions: ONLY_ANSWERED,
    folders: folder("Subscriptions"),
    kind: "chat",
    name: "errand-what-am-i-paying-for",
    prompt:
      "what am I paying for every month? It's in the Subscriptions folder",
  }),
  defineEval({
    assertions: ONLY_ANSWERED,
    folders: folder("Podcast"),
    kind: "chat",
    name: "errand-podcast-next",
    prompt:
      "I've got a little time this weekend for the podcast, where we are is in the Podcast folder. What do you think I should do next on it?",
  }),
];
