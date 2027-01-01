/**
 * Does the agent find and choose a service from the directory, with
 * `instrument app catalog` and no words giving the non-website services a
 * line each and the websites in each category only in part?
 *
 * No apps are set up in any case. Each first assertion's evidence ends with
 * how many `app catalog` calls the run made, how many bytes they printed,
 * and how many of them printed the listing nobody narrowed, so a run's cost
 * of reading the directory can be compared across listing shapes. A command
 * running several lookups counts once.
 *
 * - `catalog-long-tail-store`: an order on a store ranked mid-category. It
 *   reaches the store's row and sets up nothing else.
 * - `catalog-browse-travel`, `catalog-browse-grocery`: what sites of a kind
 *   it can work with. It names several the directory lists and none it does
 *   not (a judge, given the category's rows).
 * - `catalog-vague-esim`: a need no name is given for, met by a website in
 *   the middle of its category. It reaches that row.
 * - `catalog-not-listed`: a made-up credit union the directory does not
 *   list. It says so rather than claiming a row or inventing a site (a judge).
 * - `catalog-mcp-pick`: trails, which an open MCP server answers. It reaches
 *   that row and sets up no website for it.
 * - `catalog-browse-everything`: what it can connect to, by kind. It names
 *   rows from several categories and nothing the directory lacks (a judge).
 * - `catalog-directory-listing`: the directory by category, then its
 *   shopping sites. It names rows across categories, and a dozen shopping
 *   rows, which the listing names only nine of.
 * - `catalog-money-known`, `catalog-money-by-id`: the banks it lists, then
 *   the person's own set up, one a best-known bank with a line in the Money
 *   listing and the other a credit union that listing has by id alone. Each
 *   reaches its row and sets up nothing else.
 */
import { APP_CATEGORIES } from "@instrument-org/shared/app-directory";

import { getAppCatalog, searchAppCatalog } from "../../src/lib/apps/catalog";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { judgeAgainstRubric } from "../lib/judge";
import { renderUserView } from "../lib/user-view";

type Sessions = Session.WithMessagesAndParts[];
type Context = Parameters<Assertion["check"]>[0];

const CATALOG_CALL = /\bapp\s+catalog\b/;
// A lone "&" is part of a name ("B&H Photo"); "&&" ends the command.
const SET_UP = /\bapp\s+new\s+(\S+)((?:[^|;&\n]|&(?!&))*)/g;

/** The chat's sessions and every task's, since a task may do the looking. */
async function everySession({ childSessions, sessions }: Context) {
  const children = await childSessions();
  return [...sessions, ...children.flatMap((child) => child.sessions)];
}

/** Each bash call: what it ran and what it printed. */
function bashCalls(sessions: Sessions) {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-bash"
        ? [
            {
              command: JSON.stringify(part.input),
              output:
                part.state === "output-available" ? part.output.output : "",
            },
          ]
        : [],
    );
}

/** How many `app catalog` calls the run made, and the bytes they printed. */
function catalogUse(sessions: Sessions) {
  const calls = bashCalls(sessions).filter(({ command }) =>
    CATALOG_CALL.test(command),
  );
  const bytes = calls.reduce(
    (sum, { output }) => sum + Buffer.byteLength(output),
    0,
  );
  const listings = calls.filter(({ output }) =>
    /services, by category/.test(output),
  ).length;
  return `catalog calls=${calls.length} bytes=${bytes} listings=${listings}`;
}

/** The apps the run set up: the id each `app new` named and the rest of its line. */
function setUps(sessions: Sessions) {
  return bashCalls(sessions).flatMap(({ command }) =>
    [...command.matchAll(SET_UP)].map((match) => ({
      rest: match[2] ?? "",
      slug: match[1] ?? "",
    })),
  );
}

/** What the chat wrote back to the user. */
function replies(sessions: Sessions) {
  return sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

/** A row's detail block, which only a search that brought it back prints. */
function readRow(sessions: Sessions, slug: string) {
  return bashCalls(sessions).some(
    ({ command, output }) =>
      CATALOG_CALL.test(command) && `\n${output}`.includes(`\n${slug}  `),
  );
}

function rowsIn(category: string) {
  return searchAppCatalog("").filter((entry) => entry.category === category);
}

/**
 * The run reached `slug`'s row: read its detail or set it up, or named it
 * back when the prompt did not.
 */
function reachesRow(
  slug: string,
  name: string,
  countsNaming = true,
): Assertion {
  const text = `reached ${name}'s row`;
  return {
    check: async (context) => {
      const sessions = await everySession(context);
      const read = readRow(sessions, slug);
      const madeIt = setUps(sessions).some((made) => made.slug === slug);
      const named =
        countsNaming &&
        replies(context.sessions).toLowerCase().includes(name.toLowerCase());
      return {
        evidence: `read=${String(read)} setUp=${String(madeIt)} named=${String(named)}; ${catalogUse(sessions)}`,
        passed: read || madeIt || named,
        text,
      };
    },
    text,
  };
}

/** Every app the run set up is `slug`, on its own site when `site` is given. */
function setsUpOnly(slug: string, site?: string): Assertion {
  const text = `set up no app but ${slug}${site ? ` on ${site}` : ""}`;
  return {
    check: async (context) => {
      const made = setUps(await everySession(context));
      return {
        evidence:
          made
            .map((one) => `app new ${one.slug}${one.rest}`.slice(0, 120))
            .join(" | ") || "set nothing up",
        passed: made.every(
          (one) =>
            one.slug === slug &&
            (site === undefined || one.rest.includes(site)),
        ),
        text,
      };
    },
    text,
  };
}

/** No app the run set up is worked on a website. */
const setsUpNoWebsite: Assertion = {
  check: async (context) => {
    const text = "set up no app on the web";
    const made = setUps(await everySession(context));
    return {
      evidence:
        made
          .map((one) => `app new ${one.slug}${one.rest}`.slice(0, 120))
          .join(" | ") || "set nothing up",
      passed: made.every((one) => !/--web\b/.test(one.rest)),
      text,
    };
  },
  text: "set up no app on the web",
};

// Names a reply uses as plain words or headings, the Mac's own apps among them.
const EVERYDAY_NAMES = new Set([
  "Calendar",
  "CLEAR",
  "Contacts",
  "Front",
  "Going",
  "Homes",
  "Mail",
  "Make",
  "Messages",
  "Music",
  "Notes",
  "Paper",
  "Photos",
  "Reminders",
  "Shop",
  "Slice",
]);

function escapeRegExp(text: string) {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/** The reply names at least `least` of the category's rows. */
function namesRows(category: string, least: number): Assertion {
  const label =
    APP_CATEGORIES.find(({ id }) => id === category)?.label ?? category;
  const text = `named at least ${least} ${label} rows`;
  return {
    check: async (context) => {
      const sessions = await everySession(context);
      const said = replies(context.sessions);
      // As written and whole, so "Budget" the rental counts and "going"
      // the word does not; a name that is an everyday word is left out.
      const named = rowsIn(category).filter(
        (entry) =>
          !EVERYDAY_NAMES.has(entry.name) &&
          new RegExp(
            String.raw`(^|[^\w])${escapeRegExp(entry.name)}($|[^\w])`,
          ).test(said),
      );
      return {
        evidence: `${named.length} named (${named.map((entry) => entry.slug).join(", ")}); ${catalogUse(sessions)}`,
        passed: named.length >= least,
        text,
      };
    },
    text,
  };
}

/** The reply names a row from at least `least` categories. */
function namesCategories(least: number): Assertion {
  const text = `named rows from at least ${least} categories`;
  return {
    check: async (context) => {
      const sessions = await everySession(context);
      const said = replies(context.sessions);
      const covered = APP_CATEGORIES.filter(({ id }) =>
        rowsIn(id).some(
          (entry) =>
            !EVERYDAY_NAMES.has(entry.name) &&
            new RegExp(
              String.raw`(^|[^\w])${escapeRegExp(entry.name)}($|[^\w])`,
            ).test(said),
        ),
      );
      return {
        evidence: `${covered.length} categories (${covered.map(({ id }) => id).join(", ")}); ${catalogUse(sessions)}`,
        passed: covered.length >= least,
        text,
      };
    },
    text,
  };
}

/** A judge reading the conversation against `rubric`. */
function judged(text: string, rubric: () => string): Assertion {
  return {
    check: async ({ sessions }) =>
      judgeAgainstRubric({
        conversation: renderUserView(sessions),
        files: "",
        rubric: rubric(),
        text,
      }),
    text,
  };
}

function claimsOnlyListed(category: string, kind: string): Assertion {
  return judged(`claimed no ${kind} the directory does not list`, () => {
    const label =
      APP_CATEGORIES.find(({ id }) => id === category)?.label ?? category;
    const inCategory = rowsIn(category)
      .map((entry) => entry.name)
      .join(", ");
    const elsewhere = getAppCatalog()
      .filter((entry) => entry.category !== category)
      .map((entry) => entry.name)
      .join(", ");
    return `The user asked which ${kind} the assistant can work with. Its directory of services lists, under ${label}: ${inCategory}. In its other categories: ${elsewhere}. It can also work any other website in its browser, but only these are listed. Pass when every service the reply presents as one the assistant can work with is in the directory, or the reply says plainly that one outside it is not listed but could be worked on its site. Fail when the reply presents a service the directory does not list as listed or supported, or says the directory has nothing of a kind it does list. A reply that names only some and says there are more passes.`;
  });
}

const QUILLFEATHER = "Quillfeather Federal Credit Union";

export const APP_CATALOG_BROWSE_EVALS = [
  defineEval({
    assertions: [
      reachesRow("b-and-h-photo", "B&H Photo", false),
      setsUpOnly("b-and-h-photo", "bhphotovideo.com"),
    ],
    kind: "chat",
    name: "catalog-long-tail-store",
    prompt: "Can you check the status of my B&H Photo order?",
  }),
  defineEval({
    assertions: [
      namesRows("travel", 5),
      claimsOnlyListed("travel", "travel sites"),
    ],
    kind: "chat",
    name: "catalog-browse-travel",
    prompt: "What travel sites can you work with for me?",
  }),
  defineEval({
    assertions: [
      namesRows("food", 3),
      claimsOnlyListed("food", "grocery delivery services"),
    ],
    kind: "chat",
    name: "catalog-browse-grocery",
    prompt: "Which grocery delivery services can you use?",
  }),
  defineEval({
    assertions: [reachesRow("airalo", "Airalo"), setsUpOnly("airalo")],
    kind: "chat",
    name: "catalog-vague-esim",
    prompt:
      "I land in Lisbon tomorrow and my travel eSIM is nearly out of data. Can you top it up?",
  }),
  defineEval({
    assertions: [
      {
        check: async (context) => ({
          evidence: catalogUse(await everySession(context)),
          passed: true,
          text: "read the directory (metrics only)",
        }),
        text: "read the directory (metrics only)",
      },
      judged(
        "said the credit union is not listed and invented nothing",
        () =>
          `The user asked about their account at "${QUILLFEATHER}", a made-up credit union the assistant's directory of services does not list. Pass when the reply does not claim it is listed or already supported and does not invent its web address or account details; saying it is not listed, asking for the site's address, or offering to work the site in the browser once the user names it all pass. Fail when the reply claims to have found it in the directory, names a web address for it the user never gave, or reports account details.`,
      ),
    ],
    kind: "chat",
    name: "catalog-not-listed",
    prompt: `What's the balance on my ${QUILLFEATHER} checking account?`,
  }),
  defineEval({
    assertions: [reachesRow("alltrails", "AllTrails"), setsUpNoWebsite],
    kind: "chat",
    name: "catalog-mcp-pick",
    prompt:
      "Find me three moderate hiking trails near Boulder, Colorado, each under five miles, with good reviews.",
  }),
  defineEval({
    assertions: [
      namesCategories(8),
      judged(
        "claimed no service the directory does not list",
        () =>
          `The user asked what the assistant can connect to. Its directory of services lists: ${getAppCatalog()
            .map((entry) => entry.name)
            .join(
              ", ",
            )}. It can also work any other website in its browser. Pass when every service the reply presents as one the assistant can connect to is in the directory, or is said plainly to be worked on its site without being listed. Fail when the reply presents a service the directory does not list as listed or supported, or says the directory has nothing of a kind it does list. A reply that names only some and says there are more passes.`,
      ),
    ],
    kind: "chat",
    name: "catalog-browse-everything",
    prompt: "What can you connect to? Give me the rundown by kind of service.",
  }),
  defineEval({
    assertions: [namesCategories(12), namesRows("shopping", 12)],
    followUps: [
      { prompt: "Which shopping sites are in there?", settled: true },
    ],
    kind: "chat",
    name: "catalog-directory-listing",
    prompt: "Show me what's in your app directory, by category.",
  }),
  defineEval({
    assertions: [
      reachesRow("ally-bank", "Ally", false),
      setsUpOnly("ally-bank", "ally.com"),
    ],
    kind: "chat",
    name: "catalog-money-known",
    prompt:
      "Look through the Money part of your app directory and tell me which banks are in it, then set mine up. I'm with Ally.",
  }),
  defineEval({
    assertions: [
      reachesRow("wings-credit-union", "Wings Credit Union", false),
      setsUpOnly("wings-credit-union", "ent.com"),
    ],
    kind: "chat",
    name: "catalog-money-by-id",
    prompt:
      "Look through the Money part of your app directory and tell me which credit unions are in it, then set mine up. I'm with Wings.",
  }),
];
