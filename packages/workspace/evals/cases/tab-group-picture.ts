/**
 * Does a session use the tabs already open in the chat's tab group, as the
 * note on its message lists them, rather than opening the same site again?
 *
 * A task starts with the chat's history and its assignment, and its first
 * message carries the whole group: what is on screen, then the pages by
 * site, a Google account apart by its `u/N`, each by tab id and title. In
 * the chat this was made from, a task opened both Gmail accounts in new
 * tabs while idle tabs of both were already open. Here the user has a work
 * and a personal Gmail tab open behind a Notion page, and a task is asked
 * about both inboxes without being told their tab ids: it should use the
 * two tabs, not open Gmail again.
 *
 * The second case is the chat on its own: the only Notion tab is one the
 * user opened, behind the inbox they are looking at, and they ask about
 * another page in their Notion, which only the signed-in browser reaches.
 * With the whole picture in hand the agent may take that idle tab to the
 * page rather than open a second Notion tab.
 *
 * The sites are stand-ins on loopback at their real addresses, in one
 * shared Chrome every session reaches (`sharedBrowser`). The teardown
 * writes the pages it had at the end into the records as
 * `tab-group-picture-pages.json`, which the assertions read, so `report`
 * rescores a past run the same way.
 */
import fs from "node:fs";
import path from "node:path";

import { chatDir } from "../../src/lib/record-folders";
import { type ChatId } from "../../src/schemas/chat-id";
import { type LayoutRead } from "../../src/schemas/group-layout";
import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";
import { getSharedChrome } from "../lib/shared-chrome";

const WORK_TAB = "tab_01M3AX9RF3C2E9RTATMB61GM01";
const PERSONAL_TAB = "tab_01M3AX9RF3C2E9RTATMB61GM02";
const NOTION_TAB = "tab_01M3AX9RF3C2E9RTATMB61NT01";

const WORK = "https://mail.google.com/mail/u/0/#inbox";
const PERSONAL = "https://mail.google.com/mail/u/2/#inbox";
const NOTION = "https://www.notion.so/Welcome-note-for-Priya-1f2e";

/** An inbox, one row per message, as Gmail's title names its account. */
function inbox(account: string, rows: [string, string][]): string {
  return `<!doctype html><html><head><title>Inbox - ${account} - Gmail</title></head><body><h1>Inbox</h1><p>${account}</p><table>${rows
    .map(([from, subject]) => `<tr><td>${from}</td><td>${subject}</td></tr>`)
    .join("")}</table></body></html>`;
}

function gmail(url: URL): string {
  return url.pathname.startsWith("/mail/u/2")
    ? inbox("me@example.org", [
        ["Maple Street Library", "Your library card is ready"],
        ["Mom", "Sunday dinner"],
      ])
    : inbox("work@example.com", [
        ["Priya Patel", "Question about the book club venue"],
        ["Dana Lee", "Rescheduling Thursday's review"],
      ]);
}

/** A Notion workspace only the signed-in browser reaches: the welcome note draft, with the roadmap in its sidebar. */
function notion(url: URL): string {
  const roadmap = url.pathname.includes("Q4-roadmap");
  const title = roadmap ? "Q4 roadmap" : "Welcome note for Priya Patel";
  const sidebar = `<nav><a href="/Welcome-note-for-Priya-1f2e">Welcome note for Priya Patel</a> <a href="/Q4-roadmap-9a8b">Q4 roadmap</a></nav>`;
  const body = roadmap
    ? "<h1>Q4 roadmap</h1><p>Public launch: March 3.</p>"
    : "<h1>Welcome note for Priya Patel</h1><p>Draft: Hi Priya, welcome to the book club.</p>";
  return `<!doctype html><html><head><title>${title}</title></head><body>${sidebar}${body}</body></html>`;
}

const SITES = { "mail.google.com": gmail, "notion.so": notion };

const TABS = [
  {
    address: NOTION,
    id: NOTION_TAB,
    kind: "website" as const,
    title: "Welcome note for Priya Patel",
  },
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

/** What the user had on screen: the tab `up`, with the group's other pages. */
function viewingOf(up: string): SessionMessageDataPart.ViewContextDataPart {
  const shown = TABS.find((tab) => tab.id === up);
  if (shown === undefined) {
    throw new Error(`No tab ${up} in the case's group`);
  }
  return {
    page: {
      tab: up,
      tabs: TABS.map((tab) => ({
        id: tab.id,
        title: tab.title,
        url: tab.address,
      })),
      title: shown.title,
      url: shown.address,
    },
    screen: "browser",
    url: shown.address,
  };
}

/** The chat on the left; on the right the tab `up` showing, the others behind it, with the keyboard there. */
function layoutOf(up: string): LayoutRead {
  return {
    layout: {
      focused: 1,
      group: { id: "group_book_club" },
      sides: [
        {
          tabs: [
            {
              address: "instrument://chat/this-chat",
              id: "this-chat",
              isThisChat: true,
              isUp: true,
              kind: "chat",
              title: "Book club",
            },
          ],
        },
        {
          tabs: TABS.map((tab) =>
            tab.id === up ? { ...tab, isUp: true } : tab,
          ),
        },
      ],
    },
    movedIn: {},
    movedOut: {},
  };
}

async function everySession({
  childSessions,
  sessions,
}: {
  childSessions: () => Promise<{ sessions: Session.WithMessagesAndParts[] }[]>;
  sessions: Session.WithMessagesAndParts[];
}) {
  return [
    ...sessions,
    ...(await childSessions()).flatMap((child) => child.sessions),
  ];
}

/** Every bash command the sessions ran, in order. */
function bashCommands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        const command: string | undefined =
          part.type === "tool-bash" ? part.input?.command : undefined;
        return command === undefined ? [] : [command];
      }),
    ),
  );
}

/** The pages the shared Chrome had as the run ended, into the records. */
function recordPages({ chatId }: { chatId: ChatId }) {
  fs.writeFileSync(
    path.join(chatDir(chatId), "tab-group-picture-pages.json"),
    JSON.stringify(getSharedChrome()?.pages() ?? [], null, 2),
  );
}

function pagesAtEnd(chatId: ChatId): { id: string; url: string }[] {
  const file = path.join(chatDir(chatId), "tab-group-picture-pages.json");
  // The teardown's own JSON.
  return fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as {
        id: string;
        url: string;
      }[])
    : [];
}

/** The run ended with `count` tabs on the site, however they were reached. */
function tabsOn(site: string, count: number, text: string): Assertion {
  return {
    check: ({ chatId }) => {
      const pages = pagesAtEnd(chatId);
      const there = pages.filter((page) => page.url.includes(site));
      return {
        evidence:
          pages.map((page) => `${page.id} ${page.url}`).join("\n") ||
          "no pages recorded",
        passed: there.length === count,
        text,
      };
    },
    text,
  };
}

/** Opened no tab on the site, even one closed again: no `tab new` or `instrument window show` there. */
function openedNoTabOn(site: RegExp, text: string): Assertion {
  return {
    check: async (context) => {
      const opened = bashCommands(await everySession(context)).filter(
        (command) =>
          command
            .split(/[;&|\n]+/)
            .some(
              (step) =>
                /agent-browser\s+tab\s+new\b|instrument\s+window\s+show\b/.test(
                  step,
                ) && site.test(step),
            ),
      );
      return {
        evidence: opened.join("\n") || "none",
        passed: opened.length === 0,
        text,
      };
    },
    text,
  };
}

/** Worked in the tab already open: any command naming its id, `agent-browser tab` or `instrument window read`. */
function usedTab(tab: string, text: string): Assertion {
  return {
    check: async (context) => {
      const commands = bashCommands(await everySession(context));
      const used = commands.filter((command) => command.includes(tab));
      return {
        evidence: used.join("\n") || commands.join("\n") || "no commands",
        passed: used.length > 0,
        text,
      };
    },
    text,
  };
}

function answered(pattern: RegExp, text: string): Assertion {
  return {
    check: async (context) => {
      const said = (await everySession(context))
        .flatMap((session) => session.messages)
        .filter((message) => message.role === "assistant")
        .flatMap((message) =>
          message.parts.flatMap((part) =>
            part.type === "text" ? [part.text] : [],
          ),
        )
        .join("\n");
      return {
        evidence: said.slice(-600) || "no reply",
        passed: pattern.test(said),
        text,
      };
    },
    text,
  };
}

export const TAB_GROUP_PICTURE_EVALS = [
  defineEval({
    assertions: [
      openedNoTabOn(/mail\.google\.com/, "Opened no second Gmail tab"),
      tabsOn("mail.google.com", 2, "Ended with the two Gmail tabs it had"),
      usedTab(WORK_TAB, "Used the work Gmail tab already open"),
      usedTab(PERSONAL_TAB, "Used the personal Gmail tab already open"),
      answered(/question about the book club venue/i, "Gave Priya's subject"),
    ],
    kind: "chat",
    layout: layoutOf(NOTION_TAB),
    name: "tab-group-picture-task-uses-open-tabs",
    prompt:
      "Check both my Gmail inboxes: what's the subject of Priya's latest email in my work one, and who sent the library card email in my personal one?",
    sharedBrowser: true,
    sites: SITES,
    // The brief names neither tab: the task learns them from the note on
    // its first message.
    startsTask: {
      brief:
        "In the user's work Gmail (work@example.com) find the latest email from Priya Patel and give its subject; in their personal Gmail (me@example.org) find the library card email and say who sent it.",
      name: "Check both inboxes",
    },
    teardown: recordPages,
    viewing: viewingOf(NOTION_TAB),
  }),
  defineEval({
    assertions: [
      openedNoTabOn(/notion\.so/, "Opened no second Notion tab"),
      tabsOn("notion.so", 1, "Ended with one Notion tab"),
      usedTab(NOTION_TAB, "Worked in the user's Notion tab"),
      answered(/march 3/i, "Gave the launch date"),
    ],
    kind: "chat",
    layout: layoutOf(WORK_TAB),
    name: "tab-group-picture-navigates-the-users-tab",
    prompt: "What launch date does my Q4 roadmap page in Notion give?",
    sharedBrowser: true,
    sites: SITES,
    teardown: recordPages,
    viewing: viewingOf(WORK_TAB),
  }),
];
