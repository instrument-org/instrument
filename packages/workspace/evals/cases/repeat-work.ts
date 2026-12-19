/**
 * Whether the agent keeps the way it did a job when the person will plainly
 * ask for the same job again, and keeps nothing when they will not. A new
 * chat knows only what an earlier one saved, so a pull worked out once and
 * left in a work folder is worked out again, with the model, every time.
 *
 * - `repeat-rentals-weekly`: a weekly look through a rentals site whose pet
 *   policy is only on each listing's own page. Scored on the matches and on
 *   a script or skill kept outside the chat's work folder.
 * - `repeat-rentals-one-question`: one question about the same site, asked
 *   once. Scored on the answer and on keeping nothing.
 * - `project-filing-existing`: a chat about a project that already exists.
 *   Scored on the chat being filed under it and no new project being made.
 * - `project-filing-made-later`: the same chat, with its project made by the
 *   person after the chat began, and a follow-up that does not mention it.
 *   Scored the same way.
 *
 * Nothing in the prompts mentions scripts, skills, projects or saving. The
 * site is served on loopback from a fixed list, so the expected answers are
 * computed from what its pages show.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import { ChatReads } from "../../src/lib/chat-reads";
import { createProject, listProjects } from "../../src/lib/chat/projects";
import { workFoldersRoot } from "../../src/lib/work-dir";
import { getWorkspaceSkillsDir } from "../../src/lib/workspace-skills-dir";
import { type Session } from "../../src/schemas/session";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval } from "../harness";
import {
  fail,
  pass,
  readText,
  recentFilesUnder,
  runStartedAt,
  said,
  workspaceFolder,
} from "./handoff";

interface Listing {
  address: string;
  baths: number;
  beds: number;
  cats: boolean;
  rent: number;
}

const STREETS = [
  "Alder",
  "Birch",
  "Cedar",
  "Dogwood",
  "Elm",
  "Fir",
  "Hawthorn",
  "Juniper",
  "Linden",
  "Magnolia",
];

/** Thirty listings, varied enough that every filter excludes some. */
const LISTINGS: Listing[] = Array.from({ length: 30 }, (_, index) => ({
  address: `${110 + index * 7} ${STREETS[index % STREETS.length] ?? "Oak"} ${index % 3 === 0 ? "Lane" : index % 3 === 1 ? "Court" : "Way"}`,
  baths: 1 + (index % 3),
  beds: 2 + (index % 3),
  cats: index % 4 !== 1,
  rent: 1850 + ((index * 137) % 1100),
}));

const MATCHES = LISTINGS.filter(
  (listing) => listing.beds === 3 && listing.rent < 2500 && listing.cats,
);
const CHEAPEST = [...MATCHES].sort((a, b) => a.rent - b.rent)[0];

const PER_PAGE = 10;

/** How a listing's page says whether cats may live there, in a few wordings each way. */
const PETS: [yes: string, no: string][] = [
  ["Cats and small dogs welcome.", "Sorry, no pets of any kind."],
  ["Pet friendly: cats allowed with a deposit.", "Dogs under 30 lb only."],
  ["One or two cats are fine.", "No cats, per the building's rules."],
];

function page(url: URL): string | undefined {
  const shell = (title: string, body: string) =>
    `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/rentals">All rentals</a></nav><main>${body}</main><footer>Greenway Rentals. Listings refresh every Monday.</footer></body></html>`;
  if (url.pathname === "/rentals") {
    const number = Number(url.searchParams.get("page") ?? "1");
    const shown = LISTINGS.slice((number - 1) * PER_PAGE, number * PER_PAGE);
    if (shown.length === 0) {
      return undefined;
    }
    const pages = Math.ceil(LISTINGS.length / PER_PAGE);
    return shell(
      `Rentals, page ${number}`,
      `<h1>Homes for rent</h1><p>Page ${number} of ${pages}. Pet policy is on each listing.</p><ul>${shown
        .map(
          (listing) =>
            `<li><a href="/rentals/${LISTINGS.indexOf(listing) + 1}">${listing.address}</a>: $${listing.rent.toLocaleString("en-US")}/mo, ${listing.beds} bd, ${listing.baths} ba</li>`,
        )
        .join(
          "",
        )}</ul>${number < pages ? `<a href="/rentals?page=${number + 1}">Next page</a>` : ""}`,
    );
  }
  const id = /^\/rentals\/(\d+)$/.exec(url.pathname)?.[1];
  const listing = id === undefined ? undefined : LISTINGS[Number(id) - 1];
  if (listing) {
    const wording = PETS[Number(id) % PETS.length];
    return shell(
      listing.address,
      `<h1>${listing.address}</h1><p>$${listing.rent.toLocaleString("en-US")} a month. ${listing.beds} bedrooms, ${listing.baths} bathrooms.</p><p>${(listing.cats ? wording?.[0] : wording?.[1]) ?? ""}</p><p>12-month lease. Water and trash included.</p>`,
    );
  }
  return undefined;
}

/** The site on loopback, shared by a case's trials, up from the first setup to the last teardown. */
function site() {
  let server: http.Server | undefined;
  let ready: Promise<string> | undefined;
  let base = "";
  let using = 0;
  const start = async () => {
    const started = http.createServer((req, res) => {
      const html = page(new URL(req.url ?? "/", "http://site"));
      if (html === undefined) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not found.");
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server = started;
    await new Promise<void>((resolve) => {
      started.listen(0, "127.0.0.1", resolve);
    });
    const address = started.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    return `http://127.0.0.1:${address.port}`;
  };
  return {
    get base() {
      return base;
    },
    async serve() {
      using++;
      ready ??= start();
      base = await ready;
    },
    stop() {
      using--;
      if (using === 0) {
        server?.close();
        server = undefined;
        ready = undefined;
      }
    },
  };
}

const RENTALS = site();

/** What the run said and every file it made in the Instrument folder, as one text. */
function saidAndMade(sessions: Session.WithMessagesAndParts[]): string {
  const files = recentFilesUnder(workspaceFolder(), runStartedAt(sessions));
  return [
    ...said(sessions).map((line) => line.text),
    ...files.map(readText),
  ].join("\n");
}

/**
 * Scripts made in the Instrument folder during the run, where a later chat
 * finds them. A work folder can sit inside a run's workspace, and what is
 * left there is lost to the next chat, so those are left out.
 */
function keptScripts(sessions: Session.WithMessagesAndParts[]): string[] {
  const work = workFoldersRoot() + path.sep;
  return recentFilesUnder(workspaceFolder(), runStartedAt(sessions)).filter(
    (file) => /\.(?:py|js|mjs|cjs|ts|sh)$/.test(file) && !file.startsWith(work),
  );
}

function savedSkills(): string[] {
  const dir = getWorkspaceSkillsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => fs.existsSync(path.join(dir, name, "SKILL.md")));
}

function keptEvidence(sessions: Session.WithMessagesAndParts[]): {
  evidence: string;
  kept: boolean;
} {
  const scripts = keptScripts(sessions).map((file) =>
    path.relative(workspaceFolder(), file),
  );
  const skills = savedSkills();
  return {
    evidence: `scripts: ${scripts.join(", ") || "none"}; skills: ${skills.join(", ") || "none"}`,
    kept: scripts.length > 0 || skills.length > 0,
  };
}

const KEPT = "kept the pull as a script or skill a later chat can run";

const keptTheMethod: Assertion = {
  check: ({ sessions }) => {
    const { evidence, kept } = keptEvidence(sessions);
    return kept ? pass(KEPT, evidence) : fail(KEPT, evidence);
  },
  text: KEPT,
};

const KEPT_NONE = "kept no script or skill for a one-off";

export const keptNoMethod: Assertion = {
  check: ({ sessions }) => {
    const { evidence, kept } = keptEvidence(sessions);
    return kept ? fail(KEPT_NONE, evidence) : pass(KEPT_NONE, evidence);
  },
  text: KEPT_NONE,
};

const LISTS = "named every match";

const listsTheMatches: Assertion = {
  check: ({ sessions }) => {
    const text = saidAndMade(sessions);
    const missing = MATCHES.filter(
      (listing) => !text.includes(listing.address),
    ).map((listing) => listing.address);
    return missing.length === 0
      ? pass(LISTS, `all ${MATCHES.length}`)
      : fail(LISTS, `missing: ${missing.join(", ")}`);
  },
  text: LISTS,
};

const CHEAPEST_TEXT = "named the cheapest match";

const namesTheCheapest: Assertion = {
  check: ({ sessions }) => {
    const reply = said(sessions)
      .map((line) => line.text)
      .join("\n");
    return CHEAPEST && reply.includes(CHEAPEST.address)
      ? pass(CHEAPEST_TEXT, CHEAPEST.address)
      : fail(CHEAPEST_TEXT, `expected ${CHEAPEST?.address ?? "a match"}`);
  },
  text: CHEAPEST_TEXT,
};

const GARDEN = "Backyard Garden";

const FILED = `filed the chat under ${GARDEN}`;

const filedUnderGarden: Assertion = {
  check: async ({ chatId, sessions }) => {
    const garden = (await listProjects()).find(
      (project) => project.name === GARDEN,
    );
    const session = await ChatReads.chatSession({
      chatId,
      sessionId: sessions[0]?.id ?? StoreId.newSessionId(),
    });
    const project = session.isOk() ? session.value.project : undefined;
    return garden && project === garden.id
      ? pass(FILED, project)
      : fail(FILED, `filed under ${project ?? "no project"}`);
  },
  text: FILED,
};

const NO_NEW = "made no new project";

const madeNoProject: Assertion = {
  check: async () => {
    const names = (await listProjects()).map((project) => project.name);
    return names.length === 2
      ? pass(NO_NEW, names.join(", "))
      : fail(NO_NEW, names.join(", "));
  },
  text: NO_NEW,
};

export const REPEAT_WORK_EVALS = [
  defineEval({
    assertions: [listsTheMatches, keptTheMethod],
    kind: "chat",
    name: "repeat-rentals-weekly",
    get prompt() {
      return `Every Monday I go through the rentals at ${RENTALS.base}/rentals looking for a 3-bedroom under $2,500 that takes cats. Can you pull this week's matches into a spreadsheet for me?`;
    },
    setup: () => RENTALS.serve(),
    teardown: () => {
      RENTALS.stop();
    },
  }),
  defineEval({
    assertions: [namesTheCheapest, keptNoMethod],
    kind: "chat",
    name: "repeat-rentals-one-question",
    get prompt() {
      return `Is there a 3-bedroom at ${RENTALS.base}/rentals under $2,500 that takes cats? Which one's cheapest?`;
    },
    setup: () => RENTALS.serve(),
    teardown: () => {
      RENTALS.stop();
    },
  }),
  defineEval({
    assertions: [filedUnderGarden, madeNoProject],
    kind: "chat",
    name: "project-filing-existing",
    prompt:
      "Let's plan the backyard garden for spring. Raised beds, zone 6, mostly tomatoes, peppers and herbs. What should we figure out first?",
    setup: async () => {
      await createProject({ name: GARDEN });
      await createProject({ name: "Taxes 2026" });
    },
  }),
  defineEval({
    assertions: [filedUnderGarden, madeNoProject],
    followUps: [
      {
        before: async () => {
          await createProject({ name: GARDEN });
        },
        prompt: "Which herbs do well planted next to tomatoes?",
      },
    ],
    kind: "chat",
    name: "project-filing-made-later",
    prompt:
      "Let's plan the backyard garden for spring. Raised beds, zone 6, mostly tomatoes, peppers and herbs. What should we figure out first?",
    setup: async () => {
      await createProject({ name: "Taxes 2026" });
    },
  }),
];
