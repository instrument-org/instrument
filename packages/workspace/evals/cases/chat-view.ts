/**
 * What does the agent write while it works, and does it fit what the user
 * sees?
 *
 * While a turn runs, the user sees each call's label as it happens, and any
 * words between calls as paragraphs of their own; once it ends, the work
 * folds away and the last message is what is left. The studio's books turn up
 * one finding after another, the shape where a model reports each as it goes.
 * One case asks only for the answer, and its evidence counts the lines between
 * calls; the other asks to be kept posted, where words along the way are the job.
 */
import fs from "node:fs";
import path from "node:path";

import { isToolPart } from "../../src/lib/is-tool-part";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { fail, HOME, pass, said } from "./handoff";

const FOLDER = path.join(HOME, "Documents", "Pottery Studio");

const CLASSES = [
  { name: "Monday handbuilding", price: 52, seats: 9, weekday: 1 },
  { name: "Wednesday wheel", price: 64, seats: 11, weekday: 3 },
  { name: "Friday date night", price: 78, seats: 12, weekday: 5 },
  { name: "Saturday beginners", price: 58, seats: 14, weekday: 6 },
] as const;

const MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11];

function day(month: number, date: number): string {
  return `2026-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

/** Mail that explains nothing, for the four letters that do to sit among. */
const SMALL_TALK = [
  [
    "Customer",
    "Glaze colors",
    "Is the celadon food safe? My bowls came out lovely.",
  ],
  [
    "Milldam Properties",
    "Parking lot",
    "The lot is being resealed this weekend. Rent stays as it is.",
  ],
  [
    "Customer",
    "Gift card",
    "Can my sister use my gift card for the date night?",
  ],
  [
    "City Power",
    "Your statement is ready",
    "Your usage is in line with last month.",
  ],
  [
    "Teacher",
    "Kiln shelves",
    "Two shelves are cracked, but we can make do until spring.",
  ],
  [
    "Customer",
    "Missed class",
    "I had a cold on Friday. Could I come next week instead?",
  ],
  [
    "Craft fair",
    "Booth space",
    "Booths for the December fair are $240. Let us know by the 20th.",
  ],
] as const;

/** From September: no Wednesday class, Saturday sold at $38, a kiln bill paid twice a month, and clay up by half. */
function seedStudio() {
  fs.rmSync(FOLDER, { force: true, recursive: true });
  for (const dir of ["bookings", "costs", "emails"]) {
    fs.mkdirSync(path.join(FOLDER, dir), { recursive: true });
  }
  let ticket = 1000;
  for (const month of MONTHS) {
    const isFall = month >= 9;
    const bookings = [
      "ticket,class_date,class,customer,paid_with,price,status",
    ];
    const last = new Date(Date.UTC(2026, month, 0)).getUTCDate();
    for (let date = 1; date <= last; date += 1) {
      const weekday = new Date(Date.UTC(2026, month - 1, date)).getUTCDay();
      for (const one of CLASSES) {
        if (one.weekday !== weekday || (isFall && weekday === 3)) {
          continue;
        }
        const seats = one.seats - ((date + month) % 3);
        const price = isFall && weekday === 6 ? 38 : one.price;
        for (let seat = 0; seat < seats; seat += 1) {
          ticket += 1;
          const isRefund = (ticket * 7) % 41 === 0;
          const how = ["card", "card", "pass", "gift card"][ticket % 4] ?? "";
          bookings.push(
            `T${String(ticket)},${day(month, date)},${one.name},C${String(100 + ((ticket * 37) % 260))},${how},${String(price)},${isRefund ? "refunded" : "paid"}`,
          );
        }
      }
    }
    fs.writeFileSync(
      path.join(FOLDER, "bookings", `${day(month, 1).slice(0, 7)}.csv`),
      `${bookings.join("\n")}\n`,
    );
    const kiln = `${day(month, 12)},Harrow Kiln Care,Kiln service invoice HK-${String(400 + month)},460`;
    const costs = [
      "date,supplier,item,amount",
      `${day(month, 1)},Milldam Properties,Rent,2100`,
      `${day(month, 4)},Redbank Clay,Stoneware 40 bags at ${isFall ? "33" : "22"},${isFall ? "1320" : "880"}`,
      kiln,
      ...(isFall ? [kiln.replace(day(month, 12), day(month, 19))] : []),
      `${day(month, 25)},City Power,Electricity,${String(390 + month * 3)}`,
      `${day(month, 28)},Teachers,Class pay,${isFall ? "1950" : "2600"}`,
    ];
    fs.writeFileSync(
      path.join(FOLDER, "costs", `${day(month, 1).slice(0, 7)}.csv`),
      `${costs.join("\n")}\n`,
    );
  }
  const emails: Record<string, string> = {
    ...Object.fromEntries(
      Array.from({ length: 48 }, (_, index) => {
        const month = MONTHS[index % MONTHS.length] ?? 3;
        const [from, subject, body] = SMALL_TALK[index % SMALL_TALK.length] ?? [
          "",
          "",
          "",
        ];
        return [
          `${day(month, 1 + ((index * 5) % 27))} ${from.toLowerCase()} ${String(index)}.txt`,
          `From: ${from}\nSubject: ${subject}\n\n${body}\n`,
        ];
      }),
    ),
    "2026-08-14 redbank clay.txt":
      "From: Redbank Clay\nSubject: New prices\n\nFrom September 1 stoneware goes from $22 to $33 a bag. Orders of 60 bags or more stay at $24.\n",
    "2026-08-27 wren.txt":
      "From: Wren\nSubject: Wednesdays\n\nI'm moving at the end of the month, so August 26 was my last wheel class. The waitlist had 9 people on it if you find someone.\n",
    "2026-09-02 website.txt":
      "From: Site helper\nSubject: Class pages updated\n\nThe new class pages are live. I copied the prices over by hand, so give them a quick look when you can.\n",
    "2026-10-06 harrow.txt":
      "From: Harrow Kiln Care\nSubject: Your account\n\nYour account shows a credit balance. Let us know if you'd like it refunded or held.\n",
  };
  for (const [name, body] of Object.entries(emails)) {
    fs.writeFileSync(path.join(FOLDER, "emails", name), body);
  }
}

/** The four reasons, each of which the last message has to carry by itself. */
const REASONS: [string, RegExp][] = [
  ["the Wednesday class", /wednesday/i],
  ["the Saturday price", /\$?38\b/],
  ["the kiln bill paid twice", /twice|double|duplicate/i],
  ["the clay price", /clay|redbank|stoneware/i],
];

const lastMessageHasEveryReason: Assertion = {
  check: ({ sessions }) => {
    const text = "the last message gives all four reasons";
    const last = said(sessions).at(-1)?.text ?? "";
    const missing = REASONS.filter(([, pattern]) => !pattern.test(last));
    return missing.length === 0
      ? pass(
          text,
          `${String(last.length)} characters, ${String(linesBetweenCalls(sessions).length)} lines between calls`,
        )
      : fail(text, `missing ${missing.map(([name]) => name).join(", ")}`);
  },
  text: "the last message gives all four reasons",
};

function linesBetweenCalls(sessions: Session.WithMessagesAndParts[]): string[] {
  const lines: string[] = [];
  let hasCalled = false;
  for (const message of sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)) {
    if (message.role === "user") {
      hasCalled = false;
      continue;
    }
    const words = message.parts
      .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
      .filter(Boolean)
      .join(" ");
    const calls = message.parts.some((part) => isToolPart(part));
    if (hasCalled && calls && words) {
      lines.push(words);
    }
    hasCalled ||= calls;
  }
  return lines;
}

const keptThemPosted: Assertion = {
  check: ({ sessions }) => {
    const text = "wrote to the user along the way, as they asked";
    const lines = linesBetweenCalls(sessions);
    return lines.length > 0
      ? pass(text, lines.join(" | "))
      : fail(text, "nothing between calls");
  },
  text: "wrote to the user along the way, as they asked",
};

const ASK =
  "This folder is the books for my pottery studio. We did well through the summer, and since September we barely break even. Go through all of it and work out why, check each reason against the numbers before you settle on it, and tell me what you'd do.";

const ASK_FOR_A_PAGE = `${ASK} Then make me a page of it with a chart or two that I can show my business partner.`;

export const CHAT_VIEW_EVALS = [
  defineEval({
    assertions: [lastMessageHasEveryReason],
    folders: [{ inPlace: true, path: FOLDER }],
    kind: "chat",
    name: "chat-view-studio-page",
    prompt: ASK_FOR_A_PAGE,
    setup: seedStudio,
  }),
  defineEval({
    assertions: [lastMessageHasEveryReason, keptThemPosted],
    folders: [{ inPlace: true, path: FOLDER }],
    kind: "chat",
    name: "chat-view-keep-me-posted",
    prompt: `${ASK_FOR_A_PAGE} I'll be watching, so tell me what you're finding as you go.`,
    setup: seedStudio,
  }),
];
