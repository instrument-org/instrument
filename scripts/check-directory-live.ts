// Asks each service the app directory lists whether it still answers the way
// its entry says, for a person to read before a directory pass. Run by hand,
// never in CI: it reaches about two thousand outside addresses, and their
// answers change by the hour.
//
//   node scripts/check-directory-live.ts [--seed <file>] [--out <file>] [--only <slug>]...
//
// --seed defaults to the directory this checkout assembled
// (packages/directory/scripts/assemble-directory.ts); --out, when given,
// gets every result as JSON. Prints the problems, worst first, then counts.
//
// What it asks:
// - each hosted MCP server (`format: "mcp"`): an `initialize`, and on a 401
//   its OAuth protected-resource and authorization-server metadata, for
//   whether it registers a client on the spot (a registration endpoint) or
//   reads a client metadata document, when the entry has no client of its own
// - each API with a test path (`apiGuide.test`, `api.test`): that path with
//   no key, which should be refused for want of one rather than missing
// - each Chrome extension's store page, and each App Store id the services'
//   icons and steps name, by Apple's lookup
// - each entry's domain and web app host in DNS
//
// Every request has a timeout, at most CONCURRENCY are in flight, and each
// says what it is in its User-Agent.
import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const repo = path.resolve(import.meta.dirname, "..");
const SERVICES = path.join(repo, "packages/directory/services");
const { values } = parseArgs({
  options: {
    only: { multiple: true, type: "string" },
    out: { type: "string" },
    seed: {
      default: path.join(repo, "packages/directory/catalog-seed.json"),
      type: "string",
    },
  },
});

const USER_AGENT =
  "InstrumentDirectoryCheck/1.0 (+https://instrument.work; checks that listed services answer)";
const TIMEOUT_MS = 15_000;
const CONCURRENCY = 12;
const MCP_PROTOCOL = "2025-06-18";

type Interface = {
  auth?: string;
  clientDocument?: true;
  clientId?: string;
  endpoint?: string;
  format: string;
  name: string;
  steps?: { action?: { open?: string } }[];
  storeId?: string;
};
type Entry = {
  api?: { endpoint: string; test: { path: string } };
  apiGuide?: { test: string };
  browserExtension?: { storeId: string };
  domain: string;
  home?: string;
  interfaces: Interface[];
  slug: string;
};

/** How bad a finding is: `dead` stops the way in, `mismatch` breaks it as written, `note` is worth a look. */
type Severity = "dead" | "mismatch" | "note" | "ok";
type Result = {
  check: string;
  detail: string;
  evidence?: string;
  severity: Severity;
  slug: string;
  target: string;
};

const seed = JSON.parse(fs.readFileSync(values.seed, "utf8")) as {
  entries: Entry[];
};
const only = values.only === undefined ? undefined : new Set(values.only);
const entries = seed.entries.filter(
  (entry) => only === undefined || only.has(entry.slug),
);

async function request(
  url: string,
  init: Omit<RequestInit, "headers"> & {
    headers?: Record<string, string>;
  } = {},
  /** How much of the body to keep. */
  keep = 4000,
): Promise<
  { body: string; headers: Headers; status: number } | { error: string }
> {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      ...init,
      headers: { "user-agent": USER_AGENT, ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.text()).slice(0, keep);
    return { body, headers: response.headers, status: response.status };
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause?.code;
    return {
      error:
        cause ??
        (error instanceof Error
          ? error.name + ": " + error.message
          : String(error)),
    };
  }
}

async function json(url: string): Promise<Record<string, unknown> | undefined> {
  const got = await request(
    url,
    { headers: { accept: "application/json" } },
    Number.POSITIVE_INFINITY,
  );
  if ("error" in got || got.status !== 200) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(got.body);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The well-known addresses for a URL's metadata, path-inserted first, as RFC 8414 and 9728 put them. */
function wellKnown(base: string, name: string): string[] {
  const url = new URL(base);
  const pathPart = url.pathname.replace(/\/+$/, "");
  return [
    ...(pathPart === ""
      ? []
      : [`${url.origin}/.well-known/${name}${pathPart}`]),
    `${url.origin}/.well-known/${name}`,
  ];
}

async function firstJson(urls: string[]) {
  for (const url of urls) {
    const found = await json(url);
    if (found) {
      return { found, url };
    }
  }
  return undefined;
}

async function checkMcp(entry: Entry, surface: Interface): Promise<Result> {
  const endpoint = surface.endpoint ?? "";
  const base = { check: "mcp", slug: entry.slug, target: endpoint };
  const got = await request(endpoint, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        capabilities: {},
        clientInfo: { name: "directory-check", version: "1.0" },
        protocolVersion: MCP_PROTOCOL,
      },
    }),
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    method: "POST",
  });
  const auth = surface.auth ?? "oauth";
  if ("error" in got) {
    return {
      ...base,
      detail: "does not answer",
      evidence: got.error,
      severity: "dead",
    };
  }
  if (got.status >= 200 && got.status < 300) {
    const isMcp = /"jsonrpc"|protocolVersion|serverInfo/.test(got.body);
    if (!isMcp) {
      return {
        ...base,
        detail: `answers ${got.status} with something other than MCP`,
        evidence: got.body.slice(0, 200),
        severity: "mismatch",
      };
    }
    return auth === "none"
      ? {
          ...base,
          detail: "answers initialize with no sign-in",
          severity: "ok",
        }
      : {
          ...base,
          detail: `answers initialize with no credentials, though the entry says ${auth}`,
          evidence: got.body.slice(0, 200),
          severity: "note",
        };
  }
  if (got.status === 401 || got.status === 403) {
    if (auth === "none") {
      return {
        ...base,
        detail: `refuses (${got.status}) though the entry says it takes no sign-in`,
        evidence: got.body.slice(0, 200),
        severity: "mismatch",
      };
    }
    if (auth !== "oauth" && auth !== "oauth-client") {
      return {
        ...base,
        detail: `refuses without a key (${got.status}), as a ${auth} server should`,
        severity: "ok",
      };
    }
    const challenge = got.headers.get("www-authenticate") ?? "";
    const named = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
    const resource = await firstJson([
      ...(named ? [named] : []),
      ...wellKnown(endpoint, "oauth-protected-resource"),
    ]);
    const issuer =
      (Array.isArray(resource?.found.authorization_servers)
        ? String(resource.found.authorization_servers[0])
        : undefined) ?? new URL(endpoint).origin;
    const server = await firstJson([
      ...wellKnown(issuer, "oauth-authorization-server"),
      ...wellKnown(issuer, "openid-configuration"),
    ]);
    const registers = typeof server?.found.registration_endpoint === "string";
    const readsDocument =
      server?.found.client_id_metadata_document_supported === true;
    const hasClient =
      surface.clientId !== undefined || surface.clientDocument === true;
    const metadata = `resource metadata ${resource ? "at " + resource.url : "missing"}; authorization server ${server ? "at " + server.url : "metadata missing"}; registration ${registers ? "yes" : "no"}; client metadata document ${readsDocument ? "yes" : "no"}`;
    if (server === undefined) {
      return {
        ...base,
        detail:
          "refuses without sign-in and publishes no authorization-server metadata",
        evidence: metadata,
        severity: hasClient ? "note" : "mismatch",
      };
    }
    if (auth === "oauth" && !registers && !readsDocument) {
      return {
        ...base,
        detail:
          "the entry signs in by registering a client on the spot, and the server registers none",
        evidence: metadata,
        severity: "mismatch",
      };
    }
    if (auth === "oauth-client" && !hasClient && (registers || readsDocument)) {
      return {
        ...base,
        detail:
          "the entry says only an approved client signs in, and the server now offers registration or a metadata document",
        evidence: metadata,
        severity: "note",
      };
    }
    return {
      ...base,
      detail: hasClient
        ? "signs in with the entry's client"
        : auth === "oauth-client"
          ? "needs a client Instrument has not got (as the entry says)"
          : "signs in with a client registered on the spot",
      evidence: metadata,
      severity: "ok",
    };
  }
  return {
    ...base,
    detail: `answers initialize with ${got.status}`,
    evidence: got.body.slice(0, 200),
    severity: got.status === 404 || got.status >= 500 ? "dead" : "mismatch",
  };
}

async function checkApi(
  entry: Entry,
  surface: Interface,
  test: string,
): Promise<Result> {
  const url = `${(surface.endpoint ?? "").replace(/\/+$/, "")}${test}`;
  const base = { check: "api", slug: entry.slug, target: url };
  const got = await request(url, { headers: { accept: "application/json" } });
  if ("error" in got) {
    return {
      ...base,
      detail: "does not answer",
      evidence: got.error,
      severity: "dead",
    };
  }
  if (got.status === 401 || got.status === 403) {
    return {
      ...base,
      detail: `refuses without a key (${got.status})`,
      severity: "ok",
    };
  }
  return {
    ...base,
    detail: `answers ${got.status} with no key, where a refusal was expected`,
    evidence: got.body.slice(0, 200),
    severity: got.status === 404 || got.status >= 500 ? "dead" : "mismatch",
  };
}

async function checkExtension(slug: string, storeId: string): Promise<Result> {
  const url = `https://chromewebstore.google.com/detail/${storeId}`;
  const base = { check: "extension", slug, target: url };
  const got = await request(url);
  if ("error" in got) {
    return {
      ...base,
      detail: "the store page does not answer",
      evidence: got.error,
      severity: "note",
    };
  }
  return got.status === 200
    ? { ...base, detail: "listed on the Chrome Web Store", severity: "ok" }
    : {
        ...base,
        detail: `the store page answers ${got.status}`,
        severity: "dead",
      };
}

/** App Store ids the services' icons and steps name, with the slugs naming each. */
function appStoreIds(): Map<number, Set<string>> {
  const ids = new Map<number, Set<string>>();
  const add = (id: number, slug: string) =>
    ids.set(id, (ids.get(id) ?? new Set()).add(slug));
  for (const entry of entries) {
    const iconFile = path.join(SERVICES, entry.slug, "icon.json");
    if (fs.existsSync(iconFile)) {
      const icon = JSON.parse(fs.readFileSync(iconFile, "utf8")) as {
        id?: number;
        source?: string;
      };
      if (icon.source === "app-store" && typeof icon.id === "number") {
        add(icon.id, entry.slug);
      }
    }
    for (const surface of entry.interfaces) {
      for (const step of surface.steps ?? []) {
        const id = /apps\.apple\.com\/.*\/id(\d+)/.exec(
          step.action?.open ?? "",
        )?.[1];
        if (id) {
          add(Number(id), entry.slug);
        }
      }
    }
  }
  return ids;
}

async function checkAppStore(
  ids: number[],
  named: Map<number, Set<string>>,
): Promise<Result[]> {
  const url = `https://itunes.apple.com/lookup?country=us&id=${ids.join(",")}`;
  const found = await json(url);
  const results = Array.isArray(found?.results)
    ? (found.results as { trackId?: number }[])
    : undefined;
  return ids.flatMap((id) =>
    [...(named.get(id) ?? [])].map((slug): Result => {
      const base = {
        check: "app-store",
        slug,
        target: `https://apps.apple.com/us/app/id${id}`,
      };
      if (results === undefined) {
        return {
          ...base,
          detail: "Apple's lookup did not answer",
          severity: "note",
        };
      }
      return results.some((result) => result.trackId === id)
        ? { ...base, detail: "on the US App Store", severity: "ok" }
        : {
            ...base,
            detail: "not on the US App Store (gone, or another country's only)",
            severity: "mismatch",
          };
    }),
  );
}

async function checkHost(
  slug: string,
  host: string,
  field: string,
  /** How bad it is that the host does not resolve. */
  missing: Severity,
): Promise<Result> {
  const base = { check: "dns", slug, target: host };
  try {
    await dns.lookup(host);
    return { ...base, detail: `${field} resolves`, severity: "ok" };
  } catch (error) {
    return {
      ...base,
      detail: `${field} does not resolve`,
      evidence: (error as { code?: string }).code ?? String(error),
      severity: missing,
    };
  }
}

/** Runs the jobs, at most CONCURRENCY at once, in order of their results. */
async function pooled<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const results = new Map<number, T>();
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const at = next++;
      const job = jobs[at];
      if (job === undefined) {
        return;
      }
      results.set(at, await job());
      done += 1;
      if (done % 100 === 0) {
        process.stderr.write(`${done}/${jobs.length}\n`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return [...results.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([, result]) => result);
}

const jobs: (() => Promise<Result | Result[]>)[] = [];
for (const entry of entries) {
  for (const surface of entry.interfaces) {
    if (surface.format === "mcp" && surface.endpoint?.startsWith("https://")) {
      jobs.push(() => checkMcp(entry, surface));
    }
    if (
      (surface.format === "openapi" || surface.format === "graphql") &&
      entry.apiGuide?.test !== undefined &&
      surface.endpoint?.startsWith("https://") &&
      !surface.endpoint.includes("{")
    ) {
      const test = entry.apiGuide.test;
      jobs.push(() => checkApi(entry, surface, test));
    }
    if (surface.format === "extension" && surface.storeId) {
      const storeId = surface.storeId;
      jobs.push(() => checkExtension(entry.slug, storeId));
    }
  }
  if (entry.api) {
    const { endpoint, test } = entry.api;
    jobs.push(() =>
      checkApi(entry, { endpoint, format: "openapi", name: "API" }, test.path),
    );
  }
  if (entry.browserExtension) {
    const storeId = entry.browserExtension.storeId;
    jobs.push(() => checkExtension(entry.slug, storeId));
  }
  // A bare domain with no address of its own (chick-fil-a.com) is only a
  // name the entry matches pages by, where its web app is on another host.
  const home = entry.home ? URL.parse(entry.home)?.hostname : undefined;
  const ownHome = home !== undefined && home !== entry.domain;
  jobs.push(() =>
    checkHost(entry.slug, entry.domain, "domain", ownHome ? "note" : "dead"),
  );
  if (home && ownHome) {
    jobs.push(() => checkHost(entry.slug, home, "web app host", "dead"));
  }
}
const named = appStoreIds();
const storeIds = [...named.keys()];
for (let at = 0; at < storeIds.length; at += 100) {
  const batch = storeIds.slice(at, at + 100);
  jobs.push(() => checkAppStore(batch, named));
}

const results = (await pooled(jobs)).flat();
const ORDER: Severity[] = ["dead", "mismatch", "note", "ok"];
results.sort(
  (a, b) =>
    ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) ||
    a.slug.localeCompare(b.slug),
);
if (values.out) {
  fs.writeFileSync(
    values.out,
    `${JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2)}\n`,
  );
}
for (const result of results.filter(({ severity }) => severity !== "ok")) {
  console.log(
    `${result.severity.padEnd(8)} ${result.slug}: ${result.check} ${result.target}: ${result.detail}${result.evidence ? ` [${result.evidence.replaceAll(/\s+/g, " ")}]` : ""}`,
  );
}
const counts = Object.fromEntries(
  ORDER.map((severity) => [
    severity,
    results.filter((result) => result.severity === severity).length,
  ]),
);
console.log(
  `\n${results.length} checks over ${entries.length} entries: ${ORDER.map((severity) => `${String(counts[severity])} ${severity}`).join(", ")}`,
);
