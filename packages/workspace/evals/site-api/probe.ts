/**
 * Sends each site's read (sites.json) through several clients and records
 * how often each gets the data back rather than a challenge.
 *
 *   node packages/workspace/evals/site-api/probe.ts [--tiers http,impersonate,headless,chrome,chrome-cookies]
 *     [--sites id,id] [--n 8] [--gap 1] [--cdp 9333] [--studio "--clean-room site-api"]
 *
 * Tiers:
 * - http: Node's fetch with a Chrome User-Agent and headers.
 * - impersonate: curl_cffi with a Chrome TLS and HTTP/2 handshake.
 * - headless: fetch() from inside the site's page in headless Google Chrome.
 * - chrome: fetch() from inside the site's page in a headed Google Chrome
 *   reached over CDP (`--cdp`), started by hand with a fresh profile.
 * - chrome-cookies: curl_cffi again, carrying the cookies the chrome tier's
 *   page was given (pass the challenge in a browser, then replay over HTTP).
 * - studio: fetch() from inside the site's page in Studio's in-app browser,
 *   through studio-drive against an instance booted with `--studio`'s flags
 *   (`boot --purpose "site api probe" --clean-room site-api`).
 *
 * Writes results.local/<time>/results.json and prints a table of successes.
 */
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const agentBrowser = createRequire(join(here, "../../package.json")).resolve(
  "agent-browser/bin/agent-browser.js",
);
const DRIVE = join(
  here,
  "../../../../.agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs",
);
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

const CHALLENGE = [
  "Just a moment",
  "_cf_chl_opt",
  "blocked by network security",
  "px-captcha",
  "captcha-delivery",
  "Robot or human",
  "Access Denied",
  "Access to this page has been denied",
  "Prove your humanity",
  "/errors/validateCaptcha",
];

type Site = {
  id: string;
  page: string;
  url: string;
  kind: "html" | "json";
  expect: string;
  headers?: Record<string, string>;
};
type Call = {
  status: number;
  len: number;
  expect: boolean;
  challenge: string | null;
  ms: number;
  error?: string;
  headers?: Record<string, string> | null;
};
type Cookie = { name: string; value: string; domain: string; path: string };
type TierResult = {
  calls: Call[];
  page?: { title: string; challenge: string | null };
};

const { values: flags } = parseArgs({
  options: {
    tiers: {
      type: "string",
      default: "http,impersonate,headless,chrome,chrome-cookies",
    },
    sites: { type: "string" },
    n: { type: "string", default: "8" },
    gap: { type: "string", default: "1" },
    cdp: { type: "string", default: "9333" },
    studio: { type: "string", default: "--clean-room site-api" },
  },
});
const n = Number(flags.n);
const gapMs = Number(flags.gap) * 1000;
const tiers = flags.tiers.split(",");
const allSites = JSON.parse(
  readFileSync(join(here, "sites.json"), "utf8"),
) as Site[];
const only = flags.sites?.split(",");
const sites = only
  ? allSites.filter((site) => only.includes(site.id))
  : allSites;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ok = (call: Call) =>
  call.status === 200 && call.expect && !call.challenge;

function requestHeaders(site: Site): Record<string, string> {
  const accept =
    site.kind === "html"
      ? "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
      : "application/json, text/plain, */*";
  return {
    "user-agent": UA,
    accept,
    "accept-language": "en-US,en;q=0.9",
    ...site.headers,
  };
}

async function viaNode(site: Site): Promise<TierResult> {
  const calls: Call[] = [];
  for (let i = 0; i < n; i++) {
    if (i) await sleep(gapMs);
    const started = performance.now();
    try {
      const response = await fetch(site.url, {
        headers: requestHeaders(site),
        signal: AbortSignal.timeout(30_000),
      });
      const body = await response.text();
      calls.push({
        status: response.status,
        len: body.length,
        expect: body.includes(site.expect),
        challenge: CHALLENGE.find((marker) => body.includes(marker)) ?? null,
        ms: Math.round(performance.now() - started),
        headers: i === 0 ? Object.fromEntries(response.headers) : null,
      });
    } catch (error) {
      calls.push({
        status: 0,
        len: 0,
        expect: false,
        challenge: null,
        ms: Math.round(performance.now() - started),
        error: String(error).slice(0, 200),
      });
    }
  }
  return { calls };
}

async function viaImpersonate(
  site: Site,
  cookies: Cookie[] = [],
): Promise<TierResult> {
  const child = spawn(
    "uv",
    ["run", "-q", "--with", "curl_cffi", "python", "-I", "impersonate.py"],
    { cwd: here },
  );
  child.stdin.end(
    JSON.stringify({
      url: site.url,
      headers: site.headers ?? {},
      cookies,
      n,
      gap: gapMs / 1000,
      expect: site.expect,
      profile: "chrome",
    }),
  );
  let out = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  let err = "";
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  await new Promise((resolve) => child.on("close", resolve));
  const calls = out
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Call);
  if (!calls.length)
    throw new Error(`impersonate.py printed nothing: ${err.slice(-400)}`);
  return { calls };
}

async function ab(session: string[], ...args: string[]): Promise<unknown> {
  const { stdout } = await run(
    "node",
    [agentBrowser, ...session, "--json", ...args],
    {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 90_000,
    },
  ).catch((error: unknown) => {
    // execFile's rejection carries what the command printed.
    const {
      stdout: printed = "",
      stderr = "",
      killed,
    } = error as {
      stdout?: string;
      stderr?: string;
      killed?: boolean;
    };
    const said = `${printed} ${stderr}`.trim().slice(-300);
    throw new Error(
      `${args.join(" ").slice(0, 40)} failed${killed ? " (timed out)" : ""}: ${said}`,
    );
  });
  // Shape from the CLI's --json output.
  const parsed = JSON.parse(stdout) as {
    success: boolean;
    data?: { result?: unknown };
    error?: string;
  };
  if (!parsed.success) throw new Error(parsed.error ?? stdout.slice(0, 300));
  return parsed.data?.result ?? parsed.data;
}

function inPageFetch(site: Site): string {
  const sameOrigin = new URL(site.url).origin === new URL(site.page).origin;
  return `(async () => {
    const started = performance.now();
    try {
      const response = await fetch(${JSON.stringify(site.url)}, {
        credentials: ${JSON.stringify(sameOrigin ? "include" : "same-origin")},
        headers: ${JSON.stringify({ accept: requestHeaders(site).accept, ...site.headers })},
      });
      const body = await response.text();
      return { status: response.status, len: body.length, expect: body.includes(${JSON.stringify(site.expect)}),
        challenge: ${JSON.stringify(CHALLENGE)}.find((m) => body.includes(m)) ?? null,
        ms: Math.round(performance.now() - started) };
    } catch (error) {
      return { status: 0, len: 0, expect: false, challenge: null, error: String(error).slice(0, 200),
        ms: Math.round(performance.now() - started) };
    }
  })()`;
}

const PAGE_STATE = `(() => { const html = document.documentElement.outerHTML;
  return { title: document.title, challenge: ${JSON.stringify(CHALLENGE)}.find((m) => html.includes(m)) ?? null }; })()`;

async function viaBrowser(
  site: Site,
  session: string[],
): Promise<TierResult & { cookies: Cookie[] }> {
  await ab(session, "open", site.page);
  await ab(session, "wait", "4000");
  const page = (await ab(session, "eval", PAGE_STATE)) as TierResult["page"];
  const calls: Call[] = [];
  for (let i = 0; i < n; i++) {
    if (i) await sleep(gapMs);
    try {
      calls.push((await ab(session, "eval", inPageFetch(site))) as Call);
    } catch (error) {
      calls.push({
        status: 0,
        len: 0,
        expect: false,
        challenge: null,
        ms: 0,
        error: String(error).slice(0, 200),
      });
    }
  }
  const host = new URL(site.url).hostname.split(".").slice(-2).join(".");
  const { cookies } = (await ab(session, "cookies", "get")) as {
    cookies: Cookie[];
  };
  return {
    calls,
    page,
    cookies: cookies.filter((cookie) => cookie.domain.endsWith(host)),
  };
}

async function viaStudio(site: Site): Promise<TierResult> {
  const pause = (ms: number) =>
    `await new Promise((r) => setTimeout(r, ${ms}));`;
  const script = `const probe = { calls: [] };
    const up = await page().url().catch(() => null);
    if (up) await page().eval(${JSON.stringify(`location.assign(${JSON.stringify(site.page)})`)});
    else await omnibar.go(${JSON.stringify(site.page)});
    ${pause(4000)}
    probe.page = await page().eval(${JSON.stringify(PAGE_STATE)});
    for (let i = 0; i < ${n}; i++) {
      if (i) { ${pause(gapMs)} }
      probe.calls.push(await page().eval(${JSON.stringify(inPageFetch(site))}));
    }
    return probe;`;
  const { stdout } = await run(
    "node",
    [DRIVE, "run", ...flags.studio.split(" "), "-e", script],
    { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 },
  ).catch((error: unknown) => {
    // execFile's rejection carries what the command printed.
    const { stderr = "" } = error as { stderr?: string };
    throw new Error(`studio-drive failed: ${stderr.slice(0, 300)}`);
  });
  // studio-drive prints one line per step, then the script's value as JSON.
  return JSON.parse(stdout.slice(stdout.indexOf("\n{") + 1)) as TierResult;
}

const VENDORS: [string, RegExp][] = [
  ["cloudflare", /^(__cf_bm|cf_clearance|_cfuvid)$/],
  ["akamai", /^(_abck|bm_sz|ak_bmsc|bm_sv|bm_mi)$/],
  ["datadome", /^datadome$/],
  ["perimeterx", /^(_px3|_pxvid|_pxhd|pxcts|_px2)$/],
  ["kasada", /^KP_UID/],
  ["aws-waf", /^aws-waf-token$/],
  ["imperva", /^(incap_ses_|visid_incap_|reese84)/],
];
function vendors(
  cookies: Cookie[],
  headers: Record<string, string> | null | undefined,
): string[] {
  const found = new Set<string>();
  for (const cookie of cookies)
    for (const [vendor, pattern] of VENDORS)
      if (pattern.test(cookie.name)) found.add(vendor);
  if (headers?.["cf-ray"]) found.add("cloudflare");
  if (headers?.["x-datadome"] || headers?.["x-dd-b"]) found.add("datadome");
  if (/AkamaiGHost/i.test(headers?.server ?? "")) found.add("akamai");
  return [...found].sort();
}

const out = join(
  here,
  "results.local",
  new Date().toISOString().replaceAll(":", "-").slice(0, 19),
);
mkdirSync(out, { recursive: true });
/** Each site's tiers by name, beside the bot vendors its cookies and headers named. */
const results: Record<string, object> = {};
const headless = ["--session", "sa-headless", "--executable-path", CHROME];
const chrome = ["--session", "sa-chrome", "--cdp", flags.cdp];

for (const site of sites) {
  const row: Record<string, TierResult> = {};
  let cookies: Cookie[] = [];
  for (const tier of tiers) {
    try {
      if (tier === "http") row.http = await viaNode(site);
      if (tier === "impersonate") row.impersonate = await viaImpersonate(site);
      if (tier === "headless") row.headless = await viaBrowser(site, headless);
      if (tier === "chrome") {
        const result = await viaBrowser(site, chrome);
        cookies = result.cookies;
        row.chrome = result;
      }
      if (tier === "studio") row.studio = await viaStudio(site);
      if (tier === "chrome-cookies")
        row["chrome-cookies"] = await viaImpersonate(site, cookies);
    } catch (error) {
      row[tier] = {
        calls: [
          {
            status: 0,
            len: 0,
            expect: false,
            challenge: null,
            ms: 0,
            error: String(error).slice(0, 300),
          },
        ],
      };
    }
  }
  const firstHeaders =
    row.http?.calls[0]?.headers ?? row.impersonate?.calls[0]?.headers;
  const found = vendors(cookies, firstHeaders);
  results[site.id] = { ...row, vendors: found };
  writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2));
  const cells = tiers.map((tier) => {
    const calls = row[tier]?.calls ?? [];
    return `${tier} ${calls.filter(ok).length}/${calls.length}`;
  });
  console.log(
    `${site.id.padEnd(13)} ${cells.join("  ")}  [${found.join(",")}]`,
  );
}
console.log(`\n${out}`);
