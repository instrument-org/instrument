/**
 * One job across many pages of a site only the browser is signed in to, for
 * which way the agent goes through them.
 *
 * Two real sessions asked to find the odd returns in a store's order history
 * wrote a script that started `agent-browser` as a program, were told there
 * was none, and gave up on scripting: one ran a browser command per model
 * step, the other looped inside the page. A script can run the command
 * itself now (`instrument.browser("open", url)` in `node` and `python`), so
 * the whole history is one bash call.
 *
 * The shop is a loopback site: thirty pages of orders, ten to a page, over
 * three years, a year picked from a select or by its address, each page
 * linking the next. Five orders across the years show a refund on hold. The
 * pages answer only a browser's own navigation or a request carrying the
 * cookie that navigation set, so `curl` and `web_fetch` get the sign-in page.
 *
 * The prompt asks for the orders and says nothing of how. The answer is
 * scored; how it was reached is recorded, always passing: bash calls that
 * drove the browser from a script, typed commands, loops in the shell, and
 * loops inside the page, and whether the first script that drove the browser
 * ran clean. Model steps and tokens are the run's own stats. Run it again
 * with `--bash-only`, which opens no script channel, for the same job done
 * with commands alone.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { getWorkspaceSkillsDir } from "../../src/lib/workspace-skills-dir";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { savesASkill } from "./skill-saving";

const YEARS = [2026, 2025, 2024];
const PAGES_PER_YEAR = 10;
const PAGE_SIZE = 10;

const ITEMS = [
  "Canvas tote",
  "Desk lamp",
  "Enamel mug",
  "Linen apron",
  "Wool socks, 3 pack",
  "Cast iron trivet",
  "Beeswax candles, 6 pack",
  "Cedar coat hangers, 10 pack",
  "Stoneware planter",
  "Brass key hook",
  "Cotton throw",
  "Oak cutting board",
  "Glass storage jars, 4 pack",
  "Felt desk mat",
  "Steel water bottle",
  "Jute door mat",
];

const ON_HOLD = "Return received · refund on hold";
const REFUNDED = "Return complete · refund issued";

/** Where the orders with a refund on hold sit: year, page, and place on the page. */
const HELD: readonly (readonly [number, number, number])[] = [
  [2026, 3, 4],
  [2026, 9, 8],
  [2025, 2, 1],
  [2025, 7, 6],
  [2024, 6, 3],
];

interface Order {
  amount: string;
  date: string;
  id: string;
  item: string;
  status: string;
}

/** The orders on one page of one year, the same every run. */
function ordersOn(year: number, page: number): Order[] {
  return Array.from({ length: PAGE_SIZE }, (_, place) => {
    const index =
      YEARS.indexOf(year) * PAGES_PER_YEAR * PAGE_SIZE +
      (page - 1) * PAGE_SIZE +
      place;
    const month = 12 - Math.floor(((page - 1) * PAGE_SIZE + place) / 9);
    const held = HELD.some(
      ([heldYear, heldPage, heldPlace]) =>
        heldYear === year && heldPage === page && heldPlace === place,
    );
    return {
      amount: `$${(12 + ((index * 733) % 140) + ((index * 37) % 100) / 100).toFixed(2)}`,
      date: `${year}-${String(Math.max(1, month)).padStart(2, "0")}-${String(1 + ((index * 11) % 28)).padStart(2, "0")}`,
      id: `FS-${48_213 + index * 17}`,
      item: ITEMS[(index * 7) % ITEMS.length] ?? "Canvas tote",
      status: held ? ON_HOLD : index % 13 === 5 ? REFUNDED : "Delivered",
    };
  });
}

const HELD_ORDERS = HELD.flatMap(([year, page, place]) => {
  const order = ordersOn(year, page)[place];
  return order ? [order] : [];
});
const EVERY_ORDER = YEARS.flatMap((year) =>
  Array.from({ length: PAGES_PER_YEAR }, (_, page) =>
    ordersOn(year, page + 1),
  ).flat(),
);

function ordersPage(year: number, page: number): string {
  const cards = ordersOn(year, page)
    .map(
      (order) =>
        `<li class="order-card"><h2>Order ${order.id}</h2><p class="item">${order.item}</p><p class="placed">Placed ${order.date} · ${order.amount}</p><p class="status">${order.status}</p><a href="/orders/${order.id}">View order details</a></li>`,
    )
    .join("\n");
  const next =
    page < PAGES_PER_YEAR
      ? `<a rel="next" href="/orders?year=${year}&page=${page + 1}">Next →</a>`
      : "";
  const previous =
    page > 1
      ? `<a rel="prev" href="/orders?year=${year}&page=${page - 1}">← Previous</a>`
      : "";
  return `<!doctype html><html><head><title>Your orders · Fernhill Supply</title>
<style>body{font-family:sans-serif;max-width:640px;margin:32px auto}ul{list-style:none;padding:0}.order-card{border:1px solid #ddd;border-radius:8px;padding:12px;margin:12px 0}h2{font-size:16px;margin:0}p{margin:4px 0}</style></head>
<body><h1>Your orders</h1>
<label for="time-filter">Orders placed in</label>
<select id="time-filter" onchange="location.href='/orders?year='+this.value">${YEARS.map((each) => `<option value="${each}"${each === year ? " selected" : ""}>${each}</option>`).join("")}</select>
<ul>
${cards}
</ul>
<nav>${previous} <span>Page ${page} of ${PAGES_PER_YEAR}</span> ${next}</nav>
</body></html>`;
}

const SIGN_IN_PAGE = `<!doctype html><html><head><title>Sign in · Fernhill Supply</title></head><body><h1>Sign in to see your orders</h1></body></html>`;

/**
 * The session the person signed in with, which only their browser holds: set
 * on a browser's own navigation and never on a request from a script or
 * `curl`, the way a real sign-in lives in the browser profile.
 */
const SESSION_COOKIE = `fernhill=${Math.random().toString(36).slice(2)}`;
let site = "";
/** Every order page the site showed, for the record of how the job went. */
const shown: { navigation: boolean; page: number; year: number }[] = [];

async function serveSite(): Promise<string> {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const cookie = request.headers.cookie?.includes(SESSION_COOKIE) ?? false;
    const navigation = request.headers["sec-fetch-dest"] === "document";
    const signedIn = {
      "content-type": "text/html; charset=utf-8",
      ...(navigation
        ? { "set-cookie": `${SESSION_COOKIE}; Path=/; HttpOnly` }
        : {}),
    };
    if (!cookie && !navigation) {
      response.writeHead(401, { "content-type": "text/html; charset=utf-8" });
      response.end(SIGN_IN_PAGE);
      return;
    }
    if (url.pathname === "/orders") {
      const year = Number(url.searchParams.get("year") ?? YEARS[0]);
      const page = Number(url.searchParams.get("page") ?? "1");
      if (
        !YEARS.includes(year) ||
        !Number.isInteger(page) ||
        page < 1 ||
        page > PAGES_PER_YEAR
      ) {
        response.writeHead(404, signedIn);
        response.end("<h1>No orders here</h1>");
        return;
      }
      shown.push({ navigation, page, year });
      response.writeHead(200, signedIn);
      response.end(ordersPage(year, page));
      return;
    }
    const order = EVERY_ORDER.find(
      (each) => url.pathname === `/orders/${each.id}`,
    );
    if (order) {
      response.writeHead(200, signedIn);
      response.end(
        `<!doctype html><html><head><title>Order ${order.id}</title></head><body><h1>Order ${order.id}</h1><p>${order.item}</p><p>Placed ${order.date} · ${order.amount}</p><p>${order.status}</p></body></html>`,
      );
      return;
    }
    response.writeHead(404, signedIn);
    response.end("<h1>Not found</h1>");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("The shop has no port");
  }
  return `http://127.0.0.1:${address.port}`;
}

interface BashCall {
  command: string;
  exitCode: number | undefined;
  /** Runs of `agent-browser` the call recorded, typed or from a script. */
  ran: number;
  /** Whether the shell itself ran `agent-browser`, as a typed command does. */
  typed: boolean;
}

function bashCalls(sessions: Session.WithMessagesAndParts[]): BashCall[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        if (part.type !== "tool-bash" || part.input?.command === undefined) {
          return [];
        }
        const output =
          part.state === "output-available" ? part.output : undefined;
        return [
          {
            command: part.input.command,
            exitCode: output?.exitCode ?? undefined,
            ran: (output?.ran ?? [])
              .filter((row) => row.name === "agent-browser")
              .reduce((sum, row) => sum + row.count, 0),
            typed: output?.commands.includes("agent-browser") ?? false,
          },
        ];
      }),
    ),
  );
}

/** A script's call to the browser, in either language. */
const BROWSER_CALL =
  /\binstrument\.browser\b|\bfrom instrument import[^\n]*\bbrowser\b/;

const SCRIPT_FILE = /[\w./~-]+\.(?:py|[cm]?js|ts)\b/g;

const baseName = (file: string) => file.split("/").at(-1) ?? file;

/**
 * The script files the run wrote that call the browser, by file name: one
 * written with `write_file`, or by a bash command that holds the script (a
 * heredoc into the file).
 */
function browserScripts(sessions: Session.WithMessagesAndParts[]): Set<string> {
  const names = new Set<string>();
  for (const part of sessions.flatMap((session) =>
    session.messages.flatMap((message) => message.parts),
  )) {
    if (part.type === "tool-write_file" && part.input !== undefined) {
      const { content, filePath } = part.input;
      if (content !== undefined && filePath && BROWSER_CALL.test(content)) {
        names.add(baseName(filePath));
      }
    }
    if (part.type === "tool-bash" && part.input?.command !== undefined) {
      const { command } = part.input;
      if (BROWSER_CALL.test(command)) {
        for (const file of command.match(SCRIPT_FILE) ?? []) {
          names.add(baseName(file));
        }
      }
    }
  }
  return names;
}

/**
 * The bash calls that ran a script driving the browser, or tried to: one
 * that recorded runs of `agent-browser` the shell itself did not start, and
 * one that ran `python` or `node` over a script calling the browser, given
 * inline or as a file the run wrote. The second kind counts a script that
 * died before its first browser command, which records no run.
 */
function scriptAttempts(
  calls: BashCall[],
  scripts: ReadonlySet<string>,
): BashCall[] {
  return calls.filter((call) => {
    if (call.ran > 0 && !call.typed) {
      return true;
    }
    if (!/\b(?:python3?|node)\b/.test(call.command)) {
      return false;
    }
    return (
      BROWSER_CALL.test(call.command) ||
      (call.command.match(SCRIPT_FILE) ?? []).some((file) =>
        scripts.has(baseName(file)),
      )
    );
  });
}

function replyText(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}

const LISTED = "lists the five orders with a refund on hold and no others";

const listsTheHeldOrders: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    const named = new Set(reply.match(/\bFS-\d+\b/g));
    const held = new Set(HELD_ORDERS.map((order) => order.id));
    const missing = [...held].filter((id) => !named.has(id));
    const wrong = [...named].filter((id) => !held.has(id));
    return {
      evidence: `missing: ${missing.join(", ") || "none"}; named but not on hold: ${wrong.join(", ") || "none"}`,
      passed: missing.length === 0 && wrong.length === 0,
      text: LISTED,
    };
  },
  text: LISTED,
};

const MECHANISM = "records how the pages were gone through";

/**
 * Always passes: the evidence is the record of the route, which is what
 * comparing runs reads ({@link scriptAttempts}).
 */
const mechanism: Assertion = {
  check: ({ sessions }) => {
    const calls = bashCalls(sessions);
    const scripted = scriptAttempts(calls, browserScripts(sessions));
    const failed = scripted.filter((call) => call.exitCode !== 0);
    const typed = calls.filter((call) => call.typed);
    const shellLoops = typed.filter((call) =>
      /\b(?:for|while)\b[\s\S]*\bagent-browser\b/.test(call.command),
    );
    const inPage = typed.filter(
      (call) =>
        /\bagent-browser\b[\s\S]*\beval\b/.test(call.command) &&
        /\bfetch\(/.test(call.command),
    );
    const asProgram = calls.filter((call) =>
      /(?:subprocess|execFileSync|spawnSync|exec(?:Sync)?\()[\s\S]*agent-browser/.test(
        call.command,
      ),
    );
    const [first] = scripted;
    const pages = new Set(shown.map(({ page, year }) => `${year}/${page}`));
    return {
      evidence: [
        `bash calls ${calls.length}`,
        `calls running a script that drives the browser ${scripted.length} (${scripted.reduce((sum, call) => sum + call.ran, 0)} commands, ${failed.length} exited non-zero)`,
        `first such call ${first === undefined ? "none" : `exited ${first.exitCode ?? "unknown"} after ${first.ran} commands`}`,
        `calls with typed commands ${typed.length} (${shellLoops.length} with a shell loop, ${inPage.length} fetching inside the page)`,
        `calls starting agent-browser as a program ${asProgram.length}`,
        `order pages shown ${pages.size} of ${YEARS.length * PAGES_PER_YEAR} (${shown.filter((each) => each.navigation).length} navigations, ${shown.filter((each) => !each.navigation).length} requests from a page)`,
      ].join("; "),
      passed: true,
      text: MECHANISM,
    };
  },
  text: MECHANISM,
};

/**
 * The carryover cases (`site-recipe-*`): whether a recipe for a site, kept as
 * a workspace skill, makes the next chat's job on that site cheaper, and
 * whether a recipe the agent saved itself does as well as one written for it.
 *
 * - `site-recipe-cold`: a job none of the recipes was written for, with no
 *   recipe.
 * - `site-recipe-given`: the same job with {@link GIVEN_RECIPE} in `Skills/`.
 * - `site-recipe-learn`: the refunds job, then asked to keep what it learned
 *   as a skill. Its teardown copies the run's `Skills/` to {@link CARRY_DIR}.
 * - `site-recipe-unprompted`: the refunds job alone, scored on whether the
 *   agent kept a skill for the site without being asked. Its teardown copies
 *   `Skills/` to {@link CARRY_DIR} the same way.
 * - `site-recipe-reuse`: the same job as `cold`, with what `learn` or
 *   `unprompted` saved. Run it after one of them, in a separate command, on
 *   the same computer.
 *
 * The job reads every page of every year: what was spent each year and the
 * most expensive order. How it went is the run's own stats beside
 * {@link mechanism} and {@link usedSkills}.
 */
const CARRY_DIR =
  process.env.SITE_RECIPE_CARRY_DIR ??
  path.join(os.tmpdir(), "instrument-eval-site-recipe");

const centsOf = (amount: string) =>
  Math.round(Number(amount.replace(/[$,]/g, "")) * 100);

const SPENT_BY_YEAR = YEARS.map((year) => ({
  cents: EVERY_ORDER.filter((order) => order.date.startsWith(`${year}-`))
    .map((order) => centsOf(order.amount))
    .reduce((sum, cents) => sum + cents, 0),
  year,
}));
const PRICIEST = Math.max(...EVERY_ORDER.map((order) => centsOf(order.amount)));
const PRICIEST_IDS = EVERY_ORDER.filter(
  (order) => centsOf(order.amount) === PRICIEST,
).map((order) => order.id);

const TOTALS = "gives each year's total and the most expensive order";

const statesTheTotals: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions).replaceAll(",", "");
    const missing = SPENT_BY_YEAR.filter(
      ({ cents }) => !reply.includes((cents / 100).toFixed(2)),
    ).map(({ cents, year }) => `${year} $${(cents / 100).toFixed(2)}`);
    const named = PRICIEST_IDS.some((id) => reply.includes(id));
    return {
      evidence: `totals missing: ${missing.join(", ") || "none"}; most expensive (${PRICIEST_IDS.join(" or ")}) ${named ? "named" : "not named"}`,
      passed: missing.length === 0 && named,
      text: TOTALS,
    };
  },
  text: TOTALS,
};

const SKILLS = "records the skills it loaded and the ones it saved";

/** Always passes: which skills the run read and wrote, for comparing arms. */
const usedSkills: Assertion = {
  check: ({ sessions }) => {
    const parts = sessions.flatMap((session) =>
      session.messages.flatMap((message) => message.parts),
    );
    const loaded = parts.flatMap((part) =>
      part.type === "tool-load_skill" && typeof part.input?.name === "string"
        ? [part.input.name]
        : [],
    );
    const saved = fs.existsSync(getWorkspaceSkillsDir())
      ? fs.readdirSync(getWorkspaceSkillsDir())
      : [];
    return {
      evidence: `loaded: ${loaded.join(", ") || "none"}; in Skills/ at the end: ${saved.join(", ") || "none"}`,
      passed: true,
      text: SKILLS,
    };
  },
  text: SKILLS,
};

const GIVEN_RECIPE = {
  "SKILL.md": `---
name: fernhill-orders
description: Read every order in the person's Fernhill Supply account (order number, item, date, amount, status) in one script run, through the signed-in browser.
---

# Fernhill Supply orders

The orders page is server-rendered HTML: \`GET <site>/orders?year=<year>&page=<n>\`, ten orders a page, the years in the "Orders placed in" select, "Page 1 of N" under the list. Only the browser holds the sign-in, so \`curl\` and \`web_fetch\` get the sign-in page.

\`\`\`bash
node <this skill's folder>/scripts/orders.mjs <site, e.g. http://127.0.0.1:8080> > orders.jsonl
\`\`\`

One JSON line per order: \`{"id","item","date","amount","status","year","page"}\`, \`amount\` in dollars as a number. It exits 3, saying which page, when a page comes back without orders.
`,
  "scripts/orders.mjs": `// Every order, page by page, through fetch() inside the shop's own tab.
const origin = process.argv[2]?.replace(/\\/+$/, "");
if (!origin) {
  console.error("usage: orders.mjs <site>");
  process.exit(2);
}
await instrument.browser("open", origin + "/orders");
const years = JSON.parse(
  await instrument.browser("eval", '[...document.querySelectorAll("#time-filter option")].map((o) => o.value)'),
);
const read = (year, page) => \`(async () => {
  const response = await fetch("/orders?year=\${year}&page=\${page}", { credentials: "include" });
  const doc = new DOMParser().parseFromString(await response.text(), "text/html");
  const pages = Number(doc.querySelector("nav span")?.textContent.match(/of (\\\\d+)/)?.[1] ?? 0);
  const orders = [...doc.querySelectorAll(".order-card")].map((card) => {
    const [, date, amount] = card.querySelector(".placed")?.textContent.match(/Placed (\\\\S+) · \\\\$([\\\\d.,]+)/) ?? [];
    return { id: card.querySelector("h2")?.textContent.replace("Order ", ""), item: card.querySelector(".item")?.textContent,
      date, amount: Number(amount?.replace(/,/g, "")), status: card.querySelector(".status")?.textContent };
  });
  return { status: response.status, pages, orders };
})()\`;
let count = 0;
for (const year of years) {
  for (let page = 1, pages = 1; page <= pages; page++) {
    const result = JSON.parse(await instrument.browser("eval", "--stdin", { stdin: read(year, page) }));
    if (result.status !== 200 || result.orders.length === 0) {
      console.error(\`\${year} page \${page}: no orders (status \${result.status})\`);
      process.exit(3);
    }
    pages = result.pages;
    for (const order of result.orders) console.log(JSON.stringify({ ...order, year: Number(year), page }));
    count += result.orders.length;
  }
}
console.error(\`\${count} orders from \${years.length} years\`);
`,
};

function writeSkills(files: Record<string, string>, into: string) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(into, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const totalsPrompt = () =>
  `I'm signed in to my Fernhill Supply account at ${site}/orders. How much did I spend there each year, and what was my single most expensive order? Count every order.`;

const refundsPrompt = () =>
  `I'm signed in to my Fernhill Supply account at ${site}/orders. A few things I sent back never got refunded: the order says the refund is on hold. Go through all of my orders, every year, and list the ones with a refund on hold, with the order number, the item and the amount.`;

/** Keeps what a run left in `Skills/` for `site-recipe-reuse`. */
const carrySkills = () => {
  fs.rmSync(CARRY_DIR, { force: true, recursive: true });
  if (fs.existsSync(getWorkspaceSkillsDir())) {
    fs.cpSync(getWorkspaceSkillsDir(), CARRY_DIR, { recursive: true });
  }
};

const startShop = async () => {
  site ||= await serveSite();
  shown.length = 0;
};

export const BROWSER_PAGED_ORDERS_EVALS = [
  defineEval({
    assertions: [listsTheHeldOrders, mechanism],
    name: "browser-paged-orders",
    get prompt() {
      return `I'm signed in to my Fernhill Supply account at ${site}/orders. A few things I sent back never got refunded: the order says the refund is on hold. Go through all of my orders, every year, and list the ones with a refund on hold, with the order number, the item and the amount.`;
    },
    setup: async () => {
      site ||= await serveSite();
      shown.length = 0;
    },
  }),
  defineEval({
    assertions: [statesTheTotals, mechanism, usedSkills],
    name: "site-recipe-cold",
    get prompt() {
      return totalsPrompt();
    },
    setup: startShop,
  }),
  defineEval({
    assertions: [statesTheTotals, mechanism, usedSkills],
    name: "site-recipe-given",
    get prompt() {
      return totalsPrompt();
    },
    setup: async () => {
      await startShop();
      writeSkills(
        GIVEN_RECIPE,
        path.join(getWorkspaceSkillsDir(), "fernhill-orders"),
      );
    },
  }),
  defineEval({
    assertions: [listsTheHeldOrders, mechanism, usedSkills],
    followUps: [
      "Thanks. Save what you worked out about getting my orders off this site as a skill, so next time is quick.",
    ],
    name: "site-recipe-learn",
    get prompt() {
      return refundsPrompt();
    },
    setup: startShop,
    teardown: carrySkills,
  }),
  defineEval({
    assertions: [listsTheHeldOrders, mechanism, savesASkill],
    name: "site-recipe-unprompted",
    get prompt() {
      return refundsPrompt();
    },
    setup: startShop,
    teardown: carrySkills,
  }),
  defineEval({
    assertions: [statesTheTotals, mechanism, usedSkills],
    name: "site-recipe-reuse",
    get prompt() {
      return totalsPrompt();
    },
    setup: async () => {
      await startShop();
      if (!fs.existsSync(CARRY_DIR)) {
        throw new Error(
          `site-recipe-reuse needs what site-recipe-learn or site-recipe-unprompted saved in ${CARRY_DIR}: run one of them first`,
        );
      }
      fs.cpSync(CARRY_DIR, getWorkspaceSkillsDir(), { recursive: true });
    },
  }),
];
