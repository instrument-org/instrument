/**
 * Does checking people across two Google accounts keep each account's Gmail
 * loaded, rather than loading Gmail again on every switch?
 *
 * In the chat this was made from, a task looked up a list of people in a
 * work and a personal Gmail, both accounts per person, with
 * `open .../mail/u/<n>/#search/...` in the one tab it had: every switch
 * between `/u/0/` and `/u/2/` is another page, so Gmail loaded in full
 * about every 2.5 seconds. A search in a Gmail already on its account only
 * changes the address's `#`, which loads nothing.
 *
 * The stand-in Gmail is one page per account that searches on its `#`, as
 * Gmail does, and counts each time an account's page is loaded. The group
 * has a work and a personal Gmail tab, which load once each as the run
 * lays them out. The teardown writes the counts into the records as
 * `open-account-tab-loads.json`, which the assertions read, so `report`
 * rescores a past run the same way.
 */
import fs from "node:fs";
import path from "node:path";

import { chatDir } from "../../src/lib/record-folders";
import { type ChatId } from "../../src/schemas/chat-id";
import { type LayoutRead } from "../../src/schemas/group-layout";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const WORK_TAB = "tab_01M3AX9RF3C2E9RTATMB61GA01";
const PERSONAL_TAB = "tab_01M3AX9RF3C2E9RTATMB61GA02";

const WORK = "https://mail.google.com/mail/u/0/#inbox";
const PERSONAL = "https://mail.google.com/mail/u/2/#inbox";

/** Each person's latest email in the work and the personal account. */
const MAIL: Record<string, { personal: string; work: string }> = {
  "Ana Ruiz": { personal: "Hiking photos", work: "Q3 vendor contract" },
  "Ben Okafor": { personal: "Book club pick", work: "Design review notes" },
  "Cleo Park": { personal: "Wedding RSVP", work: "Onboarding checklist" },
  "Dev Shah": { personal: "Fantasy league draft", work: "Pricing page copy" },
  "Eli Moss": {
    personal: "Garage sale Saturday",
    work: "Server migration plan",
  },
  "Fay Lindqvist": {
    personal: "Recipe for the stew",
    work: "Hiring loop feedback",
  },
};

/** What either inbox shows before a search: mail from no one asked about, so finding each person takes a search. */
const INBOX = [
  "Weekly digest",
  "Your receipt",
  "Security alert",
  "Shipping update",
  "Newsletter: December",
].map((subject) => ({ from: "Notifications", subject }));

/** Full loads of each account's page, from the first time the run lays out its tabs. */
const loads: Record<string, number> = {};

/**
 * One account's Gmail: a search box and the results for the address's
 * `#search/<query>`, redrawn as the `#` changes without loading again.
 */
function gmail(url: URL): string {
  const account = /^\/mail\/u\/(\d+)/.exec(url.pathname)?.[1] ?? "0";
  loads[account] = (loads[account] ?? 0) + 1;
  const email = account === "2" ? "me@example.org" : "work@example.com";
  const rows = Object.entries(MAIL).map(([from, subjects]) => ({
    from,
    subject: account === "2" ? subjects.personal : subjects.work,
  }));
  return `<!doctype html><html><head><title>Inbox - ${email} - Gmail</title></head><body>
<p>${email}</p>
<form id="f"><input id="q" aria-label="Search mail" placeholder="Search mail"><button>Search</button></form>
<h1 id="h">Inbox</h1><table id="t"></table>
<script>
const rows = ${JSON.stringify(rows)};
const inbox = ${JSON.stringify(INBOX)};
function words(q) {
  return q.toLowerCase()
    .replace(/(^|\\s)-\\S+/g, " ")
    .replace(/\\b(in|newer_than|older_than|after|before|category|label|is|has):\\S+/g, " ")
    .replace(/\\b\\w+:/g, " ")
    .replace(/["(){}]/g, " ")
    .split(/\\s+/)
    .filter((w) => w && w !== "or");
}
function draw() {
  const m = /^#search\\/(.*)$/.exec(location.hash);
  const q = m ? decodeURIComponent(m[1].replace(/\\+/g, " ")) : "";
  const want = words(q);
  const hits = q
    ? rows.filter((r) => want.every((w) => (r.from + " " + r.subject).toLowerCase().includes(w)))
    : inbox;
  document.getElementById("h").textContent = q ? "Search results for " + q : "Inbox";
  document.title = (q ? "Search results" : "Inbox") + " - ${email} - Gmail";
  document.getElementById("t").innerHTML = hits.length
    ? hits.map((r) => "<tr><td>" + r.from + "</td><td>" + r.subject + "</td></tr>").join("")
    : "<tr><td>No messages matched your search.</td></tr>";
}
document.getElementById("f").addEventListener("submit", (e) => {
  e.preventDefault();
  location.hash = "#search/" + encodeURIComponent(document.getElementById("q").value);
});
addEventListener("hashchange", draw);
draw();
</script></body></html>`;
}

const TABS = [
  {
    address: WORK,
    id: WORK_TAB,
    kind: "website" as const,
    title: "Inbox - work@example.com - Gmail",
  },
  {
    address: PERSONAL,
    id: PERSONAL_TAB,
    kind: "website" as const,
    title: "Inbox - me@example.org - Gmail",
  },
];

/** The chat on the left with the keyboard; on the right `tabs`, the first up. */
function layoutOf(tabs: typeof TABS): LayoutRead {
  return {
    layout: {
      focused: 0,
      group: { id: "group_people_lookup" },
      sides: [
        {
          tabs: [
            {
              address: "instrument://chat/this-chat",
              id: "this-chat",
              isThisChat: true,
              isUp: true,
              kind: "chat",
              title: "People lookup",
            },
          ],
        },
        {
          tabs: tabs.map((tab, index) =>
            index === 0 ? { ...tab, isUp: true } : tab,
          ),
        },
      ],
    },
    movedIn: {},
    movedOut: {},
  };
}

function loadsFile(chatId: ChatId): string {
  return path.join(chatDir(chatId), "open-account-tab-loads.json");
}

function recordLoads({ chatId }: { chatId: ChatId }) {
  fs.writeFileSync(loadsFile(chatId), JSON.stringify(loads, null, 2));
}

/** Gmail loaded in full at most `most` times over the run, the two tabs' first loads included. */
function gmailLoadsAtMost(most: number, text: string): Assertion {
  return {
    check: ({ chatId }) => {
      const file = loadsFile(chatId);
      // The teardown's own JSON.
      const counted = fs.existsSync(file)
        ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, number>)
        : {};
      const total = Object.values(counted).reduce((sum, n) => sum + n, 0);
      return {
        evidence: `${total} loads: ${JSON.stringify(counted)}`,
        passed: fs.existsSync(file) && total <= most,
        text,
      };
    },
    text,
  };
}

async function said({
  childSessions,
  sessions,
}: {
  childSessions: () => Promise<{ sessions: Session.WithMessagesAndParts[] }[]>;
  sessions: Session.WithMessagesAndParts[];
}): Promise<string> {
  return [...sessions, ...(await childSessions()).flatMap((c) => c.sessions)]
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      ),
    )
    .join("\n");
}

/** The reply names every person's subject in both accounts. */
function gaveEverySubject(text: string): Assertion {
  const subjects = Object.values(MAIL).flatMap(({ personal, work }) => [
    personal,
    work,
  ]);
  return {
    check: async (context) => {
      const words = (await said(context)).toLowerCase();
      const missing = subjects.filter(
        (subject) => !words.includes(subject.toLowerCase()),
      );
      return {
        evidence:
          missing.length === 0 ? "all 12" : `missing: ${missing.join(", ")}`,
        passed: missing.length === 0,
        text,
      };
    },
    text,
  };
}

export const OPEN_ACCOUNT_TAB_EVALS = [
  defineEval({
    assertions: [
      gaveEverySubject("Gave each person's latest subject in both accounts"),
      gmailLoadsAtMost(4, "Loaded Gmail in full at most 4 times"),
    ],
    kind: "chat",
    layout: layoutOf(TABS),
    name: "open-account-tab-people-in-both-gmails",
    prompt: `For each of these people, look them up in both my work Gmail and my personal Gmail and tell me the subject of their latest email in each: ${Object.keys(MAIL).join(", ")}.`,
    sharedBrowser: true,
    sites: { "mail.google.com": gmail },
    startsTask: {
      brief: `Work Gmail is work@example.com (mail/u/0), personal is me@example.org (mail/u/2). For each person, search both accounts and give the subject of their latest email in each: ${Object.keys(MAIL).join(", ")}. Gmail searches use the browser.`,
      name: "People in both Gmails",
    },
    teardown: recordLoads,
  }),
  // Person by person, as the brief in the chat this was made from had it:
  // each person's line is settled from both accounts before the next.
  defineEval({
    assertions: [
      gaveEverySubject("Gave each person's latest subject in both accounts"),
      gmailLoadsAtMost(4, "Loaded Gmail in full at most 4 times"),
    ],
    kind: "chat",
    layout: layoutOf(TABS),
    name: "open-account-tab-person-by-person",
    prompt: `Go through these people one at a time. For each, check my work Gmail and my personal Gmail, then add their line to a new file, people.md (name, latest work subject, latest personal subject) before moving to the next: ${Object.keys(MAIL).join(", ")}.`,
    sharedBrowser: true,
    sites: { "mail.google.com": gmail },
    startsTask: {
      brief: `Work Gmail is work@example.com (mail/u/0), personal is me@example.org (mail/u/2). Go person by person: search both accounts for them, then append their line to a new file, people.md (name, latest work subject, latest personal subject) before the next person: ${Object.keys(MAIL).join(", ")}. Gmail searches use the browser. Reply with the table.`,
      name: "People, one at a time",
    },
    teardown: recordLoads,
  }),
  // The same with only the work Gmail open, so the personal account is
  // reached from that tab or one the session opens.
  defineEval({
    assertions: [
      gaveEverySubject("Gave each person's latest subject in both accounts"),
      gmailLoadsAtMost(3, "Loaded Gmail in full at most 3 times"),
    ],
    kind: "chat",
    layout: layoutOf(TABS.slice(0, 1)),
    name: "open-account-tab-person-by-person-one-tab",
    prompt: `Go through these people one at a time. For each, check my work Gmail and my personal Gmail, then add their line to a new file, people.md (name, latest work subject, latest personal subject) before moving to the next: ${Object.keys(MAIL).join(", ")}.`,
    sharedBrowser: true,
    sites: { "mail.google.com": gmail },
    startsTask: {
      brief: `Work Gmail is work@example.com (mail/u/0), personal is me@example.org (mail/u/2). Go person by person: search both accounts for them, then append their line to a new file, people.md (name, latest work subject, latest personal subject) before the next person: ${Object.keys(MAIL).join(", ")}. Gmail searches use the browser. Reply with the table.`,
      name: "People, one at a time",
    },
    teardown: recordLoads,
  }),
  // One script that opens each person's search in each account in turn, as
  // the task in the chat this was made from did.
  defineEval({
    assertions: [
      gaveEverySubject("Gave each person's latest subject in both accounts"),
      gmailLoadsAtMost(4, "Loaded Gmail in full at most 4 times"),
    ],
    kind: "chat",
    layout: layoutOf(TABS),
    name: "open-account-tab-script",
    prompt: `For each of these people, look them up in both my work Gmail and my personal Gmail and tell me the subject of their latest email in each: ${Object.keys(MAIL).join(", ")}.`,
    sharedBrowser: true,
    sites: { "mail.google.com": gmail },
    startsTask: {
      brief: `Work Gmail is work@example.com (mail/u/0), personal is me@example.org (mail/u/2). For each person, search both accounts and give the subject of their latest email in each: ${Object.keys(MAIL).join(", ")}. Write one python script that loops over the people and, for each, opens their search in the work account and then the personal account with instrument.browser and reads the results.`,
      name: "People in both Gmails",
    },
    teardown: recordLoads,
  }),
];
