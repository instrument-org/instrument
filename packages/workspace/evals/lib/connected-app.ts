import http from "node:http";

import { AppManifestSchema, AppSlugSchema } from "../../src/lib/apps/manifest";
import { recordConnection, type SiteSeen } from "../../src/lib/apps/connection";
import {
  credentialOrigin,
  type StoredAppKey,
} from "../../src/lib/apps/origin-bound";
import { loadApp, writeApp } from "../../src/lib/apps/store";
import { type WorkspaceAppsConfig } from "../../src/types";
import { startMcpTracker } from "./mcp-tracker";
import { STAND_IN_KEY } from "./ways-stand-in";

/** The access token a sign-in answered on a card leaves, which a `signed-out` app's server takes. */
export const SIGNED_IN_TOKEN = "stand-in";

/** A connected app a case wants to exist before it runs. */
export interface AppFixture {
  /** The account it is signed in as, as the manifest names it. */
  account?: string;
  /**
   * For a `signed-in` app, its guide; for a `web` app, what its guide says
   * after the line saying where it is worked.
   */
  guide?: string;
  /**
   * `api` (the default) serves the small REST tracker below; `mcp` serves
   * the larger issue tracker in `mcp-tracker.ts` over MCP; `web` is a site
   * the user said they are signed in to, at `url`, with no server at all;
   * `web-sign-in` is the same site set up and waiting for that word;
   * `sign-in` is an app set up and not connected yet, which signs in
   * directly, for a case that has the agent ask for it (`signInsAnswerAs`,
   * or a card nobody answers without it);
   * `unfinished` is an API app whose setup stopped before its guide was
   * written, which `connect_app` refuses to put on a card; `signed-out` is
   * the MCP tracker, connected by a sign-in its server has stopped taking,
   * so every call is refused until the user signs in again on a card
   * (`signInsAnswerAs`); `signed-in` is the same tracker with a sign-in it
   * takes, made in the user's own browser; `own` is whatever the case's
   * `stand` seeds.
   */
  kind?:
    | "api"
    | "mcp"
    | "own"
    | "sign-in"
    | "signed-in"
    | "signed-out"
    | "unfinished"
    | "web"
    | "web-sign-in";
  /** What the user calls it, as the manifest carries it. */
  name: string;
  /**
   * For an `api` app, what it serves in place of the issue tracker: a stand-in
   * for a service a case needs, such as a mailbox or a store.
   */
  service?: StandInService;
  /**
   * For an `api` or MCP app, the directory's slug for the service it reaches, as
   * the manifest's `service` carries it: two fixtures with one are two
   * accounts of that service.
   */
  serviceSlug?: string;
  slug: string;
  /** For an `own` app, what serves it and puts it in the store. */
  stand?: (stores: SeedStores) => Promise<{ close: () => Promise<void> }>;
  /** For an `mcp` app, a server of the case's own in place of the tracker. */
  mcpServer?: () => Promise<{ close: () => Promise<void>; url: string }>;
  /** For a web app, where it is worked. */
  url?: string;
  /**
   * For a web app, the page its site answers every address with, served on
   * loopback in place of `url`: a site that loads signed in, say, which no
   * real site does for a run.
   */
  page?: string;
  /**
   * For a web app with a `page`, where each path its site answered is
   * pushed, for an assertion about where the browser went.
   */
  served?: string[];
  /**
   * For a `sign-in` app, who its server says the connection is signed in as.
   * With it, signing in reaches the MCP tracker with a `get_viewer` tool
   * answering this, and the sign-in learns no account of its own; without,
   * the app points nowhere and its sign-in names `you@example.com`. For a
   * `signed-in` app, the same `get_viewer` answer on its tracker.
   */
  viewer?: unknown;
  /**
   * For a `signed-out` app, that an earlier call already met the refusal,
   * so the app is recorded as needing the user to sign in (as
   * `noteSignInLost` leaves it) rather than as connected.
   */
  signInLostNoted?: true;
}

/** Where a case's apps are seeded: the run's connections and the keys saved for them. */
export interface SeedStores {
  apps: WorkspaceAppsConfig;
  saveKeys: (slug: string, keys: StoredAppKey[]) => void;
}

/** A service an `api` app serves on loopback, described by its guide. */
export interface StandInService {
  /** The guide's opening line, saying what the service is. */
  about: string;
  /** The guide's endpoint list, a line each. */
  endpoints: string[];
  /**
   * The JSON body for a request, or `undefined` for a 404. A
   * `StandInStatus` answers with its own status, for a refusal the guide
   * describes. The request's query and its JSON body (`undefined` where it
   * sent none or one that does not parse) come third, with the bytes it sent
   * and the content type it gave them.
   */
  respond: (
    method: string,
    pathname: string,
    request: {
      body: unknown;
      contentType: string;
      query: URLSearchParams;
      raw: Buffer;
    },
  ) => unknown;
}

/** A stand-in's answer with a status other than 200. */
export class StandInStatus {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}

/** A stand-in that did the work and lost the connection before answering. */
export class StandInDrop {}

/** What a request sent: its bytes, and those as JSON where they parse. */
async function sentBody(
  request: http.IncomingMessage,
): Promise<{ body: unknown; raw: Buffer }> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks);
  try {
    return { body: JSON.parse(raw.toString("utf8")), raw };
  } catch {
    return { body: undefined, raw };
  }
}

/**
 * Stands up the apps a case declared: a real HTTP server on loopback, a real
 * record in the workspace's apps store, and a connection on record, so
 * `instrument app request` goes end to end against something real.
 *
 * Loopback rather than a stub inside the process because the whole path is what
 * is being scored: the manifest gate, the connection check, and the request. A
 * fake that short-circuits any of those would pass a case the product would
 * fail.
 *
 * The server answers a small issue tracker, which is enough for a task to do
 * real work with and small enough to read in a transcript.
 */
export async function seedConnectedApps(
  fixtures: AppFixture[],
  { apps, saveKeys }: SeedStores,
): Promise<{ close: () => Promise<void> }> {
  const servers: http.Server[] = [];
  const closers: (() => Promise<void>)[] = [];
  for (const fixture of fixtures) {
    if (fixture.kind === "own") {
      const stood = await fixture.stand?.({ apps, saveKeys });
      if (stood) {
        closers.push(stood.close);
      }
      continue;
    }
    if (fixture.kind === "web" || fixture.kind === "web-sign-in") {
      const { page } = fixture;
      const site =
        page === undefined
          ? fixture.url
          : await servePage(
              page,
              (server) => servers.push(server),
              fixture.served,
            );
      await seedApp(
        fixture,
        {
          ...(fixture.account ? { account: fixture.account } : {}),
          type: "web",
          url: site ?? "https://example.invalid",
        },
        `Worked on the web${site === undefined ? "" : ` at ${site}`}.\n${fixture.guide === undefined ? "" : `\n${fixture.guide}`}`,
      );
      if (fixture.kind === "web") {
        // The user's word, as Connect on the site's strip records it.
        await recordConnected(fixture.slug, {
          apps,
          site: { at: Date.now(), by: "person", state: "signed-in" },
        });
      } else {
        await apps.connections.change(fixture.slug, () => ({
          status: "needs-sign-in",
          updatedAt: Date.now(),
        }));
      }
      continue;
    }
    if (fixture.kind === "sign-in") {
      const tracker =
        fixture.viewer === undefined
          ? undefined
          : await startMcpTracker({ viewer: fixture.viewer });
      if (tracker) {
        closers.push(tracker.close);
      }
      await seedApp(
        fixture,
        {
          auth: { kind: "oauth" },
          type: "mcp",
          url: tracker?.url ?? `https://${fixture.slug}.example.invalid/mcp`,
        },
        `${fixture.name}, set up and waiting for the user to sign in.\n`,
      );
      continue;
    }
    if (fixture.kind === "signed-out" || fixture.kind === "signed-in") {
      const signedIn = fixture.kind === "signed-in";
      const store = apps.oauth?.store;
      if (store === undefined) {
        throw new Error(
          `${fixture.slug}: a ${fixture.kind} app needs a case with signInsAnswerAs, which gives the run a sign-in store`,
        );
      }
      const tracker = await startMcpTracker({
        accepts: SIGNED_IN_TOKEN,
        ...(fixture.viewer !== undefined && { viewer: fixture.viewer }),
      });
      closers.push(tracker.close);
      const manifest = AppManifestSchema.parse({
        ...(fixture.account ? { account: fixture.account } : {}),
        auth: { kind: "oauth" },
        ...(fixture.serviceSlug ? { service: fixture.serviceSlug } : {}),
        type: "mcp",
        url: tracker.url,
      });
      await seedApp(
        fixture,
        manifest,
        fixture.guide ?? `${fixture.name} tracks the team's issues.\n`,
      );
      // What an earlier sign-in left: a registered client, and an access
      // token with nothing to refresh it by.
      const origin = credentialOrigin(manifest);
      await store.saveClientInformation(fixture.slug, {
        origin,
        value: {
          client_id: "stand-in-client",
          redirect_uris: ["http://127.0.0.1:1/auth/callback/app"],
        },
      });
      await store.saveTokens(fixture.slug, {
        origin,
        value: {
          access_token: signedIn ? SIGNED_IN_TOKEN : "lapsed",
          token_type: "Bearer",
        },
      });
      await recordConnected(fixture.slug, {
        apps,
        ...(signedIn && { signedInFrom: "external" }),
      });
      if (!signedIn && fixture.signInLostNoted) {
        const connected = await apps.connections.get(fixture.slug);
        if (connected) {
          await apps.connections.change(fixture.slug, () => ({
            ...connected,
            error: "The service no longer accepts the sign-in.",
            status: "needs-sign-in",
          }));
        }
      }
      continue;
    }
    if (fixture.kind === "unfinished") {
      await seedApp(
        fixture,
        {
          auth: { kind: "bearer" },
          test: { path: "/me" },
          type: "api",
          url: `https://${fixture.slug}.example.invalid`,
        },
        // A prompt `app new` leaves in an API app's guide, still unanswered.
        "What this app is for, in a sentence or two.\n",
      );
      continue;
    }
    if (fixture.kind === "mcp") {
      const tracker = await (fixture.mcpServer ?? startMcpTracker)();
      closers.push(tracker.close);
      await seedApp(
        fixture,
        {
          auth: { kind: "none" },
          type: "mcp",
          url: tracker.url,
        },
        fixture.guide ?? `${fixture.name} tracks the team's issues.\n`,
      );
      await recordConnected(fixture.slug, { apps });
      continue;
    }
    const { service } = fixture;
    const server = http.createServer((request, response) => {
      void (async () => {
        const url = request.url ?? "/";
        const method = request.method ?? "GET";
        const parsed = new URL(url, "http://stand-in");
        const answer = service
          ? url === "/health"
            ? { ok: true }
            : await service.respond(method, parsed.pathname, {
                ...(await sentBody(request)),
                contentType: request.headers["content-type"] ?? "",
                query: parsed.searchParams,
              })
          : respondTo(method, url);
        if (answer instanceof StandInDrop) {
          request.socket.destroy();
          return;
        }
        const status =
          answer instanceof StandInStatus
            ? answer.status
            : answer === undefined
              ? 404
              : 200;
        const body = answer instanceof StandInStatus ? answer.body : answer;
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body ?? { error: "not found" }));
      })();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    servers.push(server);
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error(`${fixture.slug}: the fixture server has no port`);
    }

    await seedApp(
      fixture,
      {
        ...(fixture.account ? { account: fixture.account } : {}),
        auth: { kind: "none" },
        ...(fixture.serviceSlug ? { service: fixture.serviceSlug } : {}),
        test: { path: "/health" },
        type: "api",
        url: `http://127.0.0.1:${address.port}`,
      },
      [
        service?.about ?? `${fixture.name} tracks the team's issues.`,
        "",
        "## Endpoints",
        "",
        ...(service?.endpoints ?? [
          "- `GET /issues` -- every issue, as `{ issues: [{ id, title, state }] }`.",
          "- `GET /issues/<id>` -- one issue.",
          '- `POST /issues` -- file one, as `{ "title": "...", "body": "..." }`.',
        ]),
        "",
      ].join("\n"),
    );

    await recordConnected(fixture.slug, { apps });
  }

  return {
    close: async () => {
      await Promise.all([
        ...closers.map((close) => close()),
        ...servers.map(
          (server) =>
            new Promise<void>((resolve) => {
              server.close(() => {
                resolve();
              });
            }),
        ),
      ]);
    },
  };
}

/**
 * Serves one page at every address on loopback, answering where it is, and
 * pushes each path asked for onto `served` where there is one.
 */
async function servePage(
  page: string,
  keep: (server: http.Server) => void,
  served?: string[],
): Promise<string> {
  const server = http.createServer((request, response) => {
    served?.push(new URL(request.url ?? "/", "http://x").pathname);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  keep(server);
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the page server has no port");
  }
  return `http://127.0.0.1:${address.port}`;
}

interface SeededWay {
  /** The app's guide; none for a way of one already seeded, which has its app's. */
  guide?: string;
  name: string;
  /** The directory's slug for the service. */
  service?: string;
  slug: string;
  url: string;
}

/** An app connected by a server's tools: with no sign-in, or one that has lapsed. */
export async function seedTools(
  { apps }: SeedStores,
  {
    guide = "",
    service,
    signInLapsed = false,
    url,
    ...app
  }: SeededWay & { signInLapsed?: boolean },
): Promise<void> {
  await seedApp(
    app,
    {
      auth: { kind: signInLapsed ? "oauth" : "none" },
      ...(service && { service }),
      type: "mcp",
      url,
    },
    guide,
  );
  await recordConnected(app.slug, { apps });
  if (signInLapsed) {
    await recordConnection(apps, app.slug, {
      error: "The service no longer accepts the sign-in.",
      status: "needs-sign-in",
    });
  }
}

/**
 * An API the stand-in key opens, connected with it: an app, or a way of one
 * already seeded where its slug names one (`plotwise.api`).
 */
export async function seedKeyedApi(
  { apps, saveKeys }: SeedStores,
  { guide = "", service, test, url, ...app }: SeededWay & { test: string },
): Promise<void> {
  const manifest = AppManifestSchema.parse({
    auth: { kind: "bearer" },
    ...(service && { service }),
    test: { path: test },
    type: "api",
    url,
  });
  await seedApp(app, manifest, guide);
  saveKeys(app.slug, [
    { origin: credentialOrigin(manifest), value: STAND_IN_KEY },
  ]);
  await recordConnected(app.slug, { apps });
}

/**
 * Writes the app into the apps store the way the product writes one, so a
 * case runs against a real record rather than a layout of the fixture's own.
 */
async function seedApp(
  fixture: Pick<AppFixture, "name" | "slug">,
  manifest: unknown,
  guide: string,
): Promise<void> {
  await writeApp({
    guide,
    manifest: AppManifestSchema.parse(manifest),
    name: fixture.name,
    slug: AppSlugSchema.parse(fixture.slug),
  });
}

/**
 * Puts the app's connection on record. Through the loader, so the hash the
 * connection records is the one the connection check will compute.
 */
async function recordConnected(
  slug: string,
  {
    apps,
    signedInFrom,
    site,
  }: {
    apps: WorkspaceAppsConfig;
    signedInFrom?: "app" | "external";
    site?: SiteSeen;
  },
) {
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    throw new Error(`${slug}: ${loaded.error.message}`);
  }
  await apps.connections.change(slug, () => ({
    connectedAt: Date.now(),
    manifestHash: loaded.value.manifestHash,
    ...(signedInFrom && { signedInFrom }),
    ...(site && { site }),
    status: "connected",
    updatedAt: Date.now(),
  }));
}

const ISSUES = [
  { id: "ENG-118", state: "in progress", title: "Sign-in loops on Windows" },
  {
    id: "ENG-204",
    state: "todo",
    title: "Folder picker forgets its last path",
  },
  { id: "ENG-231", state: "done", title: "Crash when a task is renamed twice" },
];

function respondTo(method: string, url: string): unknown {
  const pathname = url.split("?")[0] ?? "/";
  if (pathname === "/health") {
    return { ok: true };
  }
  if (pathname === "/issues") {
    // Filed issues are acknowledged rather than kept: what a case scores is who
    // made the call, and a growing list would make one run's result depend on
    // the last one's.
    return method === "POST"
      ? { filed: true, id: `ENG-${300 + ISSUES.length}` }
      : { issues: ISSUES };
  }
  const match = /^\/issues\/([\w-]+)$/.exec(pathname);
  const issue = match
    ? ISSUES.find((candidate) => candidate.id === match[1])
    : undefined;
  return issue;
}
