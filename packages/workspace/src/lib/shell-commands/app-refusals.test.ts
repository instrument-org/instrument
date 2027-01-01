import { type WorkspaceAppsConfig } from "../../types";
import { setImmediate } from "node:timers/promises";

import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { okAsync, type Result } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { runTool } from "../../test/helpers/run-tool";
import { forgetApps } from "../../test/helpers/seed-app";
import { ConnectApp } from "../../tools/connect-app";
import { connectAppResults } from "../../tools/connect-app-output";
import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "../apps/catalog";
import { type AppConnection } from "../apps/connection";
import { otherWays, reachFor } from "../apps/reach";
import { splitWay } from "../apps/app-ways";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { credentialOrigin } from "../apps/origin-bound";
import { appKey, appsStore, loadApp, localAppsStore } from "../apps/store";
import { ChatReads } from "../chat-reads";
import { memoryOAuth } from "../../test/helpers/memory-sign-in-pages";
import { createAppCommand } from "./app";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { NO_MODELS } from "../../test/helpers/no-models";

/**
 * What a request or a tool call says when the app has nothing connected that
 * takes it, over every app the refusal could be about, and what a listing says
 * of the app's other connections where one does. What either offers is run, as
 * printed, by the role it is told to: an offer that is itself refused leaves
 * the agent guessing.
 */

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(() =>
      Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
    ),
  },
}));

// Every ask here comes from a chat's own session, where the card is seen.
vi.mock(import("../chat/children"), async (importOriginal) => ({
  ...(await importOriginal()),
  sessionRole: () => "chat",
}));

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
const model = createMockAIGatewayModel();
const service = vi.fn<typeof fetch>(() =>
  Promise.reject(new Error("the service was reached")),
);

const host = (name: string) => `https://${name}.example`;

/** Services the directory has, by what it says of their API. */
const SERVICES = {
  barred: "inkwell",
  listed: "plotwise",
  unlisted: "mossbed",
};

const OWN = {
  api: (slug: string) => ({
    auth: { kind: "bearer" },
    test: { path: "/me" },
    type: "api",
    url: host(`api.${slug}`),
  }),
  command: (slug: string) => ({ command: slug, type: "cli" }),
  site: (slug: string) => ({ type: "web", url: host(`app.${slug}`) }),
  tools: (slug: string) => ({
    auth: { kind: "oauth" },
    type: "mcp",
    url: `${host(`mcp.${slug}`)}/mcp`,
  }),
};

const FURTHER = {
  api: OWN.api,
  billing: (slug: string) => ({
    ...OWN.api(slug),
    url: host(`billing.${slug}`),
  }),
  eu: (slug: string) => ({
    ...OWN.tools(slug),
    url: `${host(`eu.${slug}`)}/mcp`,
  }),
  reports: (slug: string) => ({
    ...OWN.api(slug),
    url: host(`reports.${slug}`),
  }),
  tools: OWN.tools,
};

/** Where a connection can stand, as its record on this computer has it. */
const STANDINGS: Record<string, Partial<AppConnection> | undefined> = {
  connected: { connectedAt: 1, status: "connected" },
  declined: { status: "declined" },
  failed: { error: "HTTP 500", status: "failed" },
  lapsed: { connectedAt: 1, status: "needs-sign-in" },
  never: undefined,
  refused: { ended: "refused", error: "not allowed", status: "failed" },
};

type Standing = keyof typeof STANDINGS;

/** Whether every setting is run, and not the few that stand for the rest. */
const sweepsAll = process.env.APP_REFUSALS === "all";

interface Setting {
  further: Partial<Record<keyof typeof FURTHER, Standing>>;
  own: { kind: keyof typeof OWN; standing: Standing };
  slug: string;
}

/** What a result has, or its error thrown with what it says, which `_unsafeUnwrap` leaves out. */
function valueOf<T>(result: Result<T, { message: string }>): T {
  if (result.isErr()) {
    throw new Error(result.error.message);
  }
  return result.value;
}

async function setUp({ further, own, slug }: Setting) {
  await forgetApps();
  // A further connection written in the same millisecond as its app's removal
  // is read as the removed app's (`holds`), so the clock is let past it.
  const removed = (await appsStore()).deletedAt(appKey(slug))?.getTime() ?? 0;
  while (Date.now() <= removed) {
    await setImmediate();
  }
  const atItsAddress = async (name: string) =>
    credentialOrigin(valueOf(await loadApp(name)).manifest);
  const memory = createMemoryAppsConfig();
  apps = {
    ...memory,
    // Each connection has a key and a sign-in: what stops a call here is
    // where the connection stands.
    getCredentials: async (name) => [
      { origin: await atItsAddress(name), value: "k3y" },
    ],
    oauth: {
      ...memoryOAuth(),
      store: {
        getClientInformation: () => Promise.resolve(undefined),
        getTokens: async (name: string) => ({
          origin: await atItsAddress(name),
          value: { access_token: "t0ken", token_type: "Bearer" },
        }),
      } as never,
    },
  };
  // Kept on this computer alone until one of its connections has worked.
  const isShared = [own.standing, ...Object.values(further)].some(
    (standing) => STANDINGS[standing]?.connectedAt !== undefined,
  );
  const store = await (isShared ? appsStore() : localAppsStore());
  const listed = slug === SERVICES.unlisted ? {} : { service: slug };
  const names = [
    [slug, own.standing],
    ...Object.entries(further).map(([id, standing]) => [
      `${slug}.${id}`,
      standing,
    ]),
  ] as [string, Standing][];
  await store.apply(
    names.map(([name]) => {
      const id = splitWay(name).way as keyof typeof FURTHER | undefined;
      return {
        key: appKey(name),
        t: "set" as const,
        value:
          id === undefined
            ? {
                guide: "GET /me",
                name: slug,
                setup: { ...OWN[own.kind](slug), ...listed },
              }
            : { setup: FURTHER[id](slug) },
      };
    }),
  );
  for (const [name, standing] of names) {
    const record = STANDINGS[standing];
    if (record !== undefined) {
      const manifestHash = valueOf(await loadApp(name)).manifestHash;
      await apps.connections.change(
        name,
        () =>
          ({
            manifestHash,
            updatedAt: 1,
            ...record,
          }) as AppConnection,
      );
    }
  }
}

/** The sites the chat has open, as a line said to open them. */
const open = new Set<string>();

let chats = 0;
async function inChat(role: "chat" | "task") {
  const chatId = ChatIdSchema.parse(`app-refusals-${++chats}`);
  const sessionId = StoreId.newSessionId();
  knowChat(chatId);
  await chatFor(sessionId, chatId);
  return {
    connect: async (slug: string) => {
      const result = await runTool(
        ConnectApp,
        {
          chatId,
          input: {
            activity: "Connecting",
            explanation: "To do the work",
            reason: "So I can do the work.",
            // A site is opened first, as the line before says to.
            ...(slug.endsWith(".site")
              ? { signedIn: [slug], slugs: [] }
              : { slugs: [slug] }),
          },
          model,
          sessionId,
          signal: AbortSignal.timeout(10_000),
        },
        createMockServices({
          models: NO_MODELS,
          ...NO_APP,
          apps,
          workspace: recordingWorkspace(),
        }),
      );
      const [asked] = connectAppResults(valueOf(result));
      return asked?.state === "failure" ? asked.message : undefined;
    },
    run: (args: string[], stdin?: string) =>
      createAppCommand({
        chatId,
        role,
        services: createMockServices({
          models: NO_MODELS,
          apps,
          personData: {},
        }),
        sessionId,
      }).execute(
        args,
        createCommandContext({
          cwd: "/Users/me/chat",
          env: new Map<string, string>(),
          fs: new InMemoryFs(),
          stdin: stdin === undefined ? EMPTY_BYTES : encodeUtf8ToBytes(stdin),
        }),
      ),
  };
}
/** Every way `further` can be that a call reads differently, for an app set up on `own`. */
function furtherOf(own: keyof typeof OWN): Setting["further"][] {
  const alone = (["api", "tools", "reports", "eu"] as const).flatMap((id) =>
    (sweepsAll ? Object.keys(STANDINGS) : ["lapsed"]).map((standing) => ({
      [id]: standing,
    })),
  );
  return [
    ...alone,
    { api: "connected", reports: "connected" },
    { api: "lapsed", reports: "connected" },
    { billing: "connected", reports: "connected" },
    { billing: "never", reports: "declined" },
    { api: "connected", tools: "lapsed" },
    { api: "declined", tools: "connected" },
  ].filter((further) => !(own in further));
}

/**
 * The settings an app set up on `kind` is asked about: each standing and each
 * service once, and each further connection beside one that works. What is
 * left out is every pairing of those, which `APP_REFUSALS=all` runs, for a
 * change to what a refusal says or offers.
 */
function settingsOf(kind: keyof typeof OWN): Setting[] {
  const standings = Object.keys(STANDINGS);
  const slugs = Object.values(SERVICES);
  const alone = standings.flatMap((standing) =>
    slugs
      .filter(
        (slug) =>
          sweepsAll || slug === SERVICES.listed || standing === "refused",
      )
      .map((slug) => ({ further: {}, own: { kind, standing }, slug })),
  );
  // What the directory says matters only where an API is to add.
  const beside = (sweepsAll ? standings : ["connected"]).flatMap((standing) =>
    furtherOf(kind).map((further) => ({
      further,
      own: { kind, standing },
      slug: SERVICES.listed,
    })),
  );
  return [...alone, ...beside];
}

/** What a line offers, in its order: commands to run, and names to ask for. */
function offersIn(line: string, slug: string) {
  return [
    ...line.matchAll(/`(instrument app [^`]+)`|connect_app with "([^"]+)"/g),
  ].map(([, command, name]) =>
    command === undefined
      ? { name: name ?? "" }
      : {
          args: command
            .replace("instrument app ", "")
            .replace(" <<'EOF'", "")
            .replace("<base-url>", host(`v1.${slug}`))
            .replace("<path>", "/me")
            .replace("<the service's site>", host(`www.${slug}`))
            .split(" "),
          stdin: command.includes("<<'EOF'") ? "GET /me" : undefined,
        },
  );
}

/** What each offer came to, by what it was and where the app stood. */
const answers = new Map<string, Promise<string | undefined>>();

/** Why an offer is refused where its refusal was read, if it is: run once for each way the app and what is offered can stand. */
function refusedOf(
  setting: Setting,
  role: "chat" | "task",
  { chat, line, named }: { chat?: boolean; line: string; named: string },
): Promise<string | undefined> {
  const id = splitWay(named).way as keyof typeof FURTHER | undefined;
  const key = JSON.stringify([
    role,
    chat,
    line,
    setting.own,
    id === undefined ? undefined : setting.further[id],
  ]);
  const known = answers.get(key);
  if (known) {
    return known;
  }
  const answer = (async () => {
    await setUp(setting);
    const here = await inChat(role);
    open.clear();
    const [, page] = /open (https:\S+) in a tab/.exec(line) ?? [];
    if (page !== undefined) {
      open.add(new URL(page).hostname);
    }
    if (chat) {
      const refused = await here.connect(named);
      // One the directory does not have is the chat's to set up first.
      return refused?.includes(`instrument app new ${named}`)
        ? undefined
        : refused;
    }
    for (const offer of offersIn(line, setting.slug)) {
      if (offer.name !== undefined) {
        const refused = await here.connect(offer.name);
        if (refused !== undefined) {
          return refused;
        }
        continue;
      }
      service.mockClear();
      const { exitCode, stderr } = await here.run(offer.args, offer.stdin);
      if (exitCode !== 0 && exitCode !== 3 && service.mock.calls.length === 0) {
        return stderr;
      }
    }
    return undefined;
  })();
  answers.set(key, answer);
  return answer;
}

/** What is wrong with one refusal. */
async function faultsOf(
  setting: Setting,
  said: string,
  role: "chat" | "task",
): Promise<string[]> {
  const faults: string[] = [];
  const withoutAddresses = said.replaceAll(/https:\S+/g, "");
  if (new RegExp(`\\b${setting.slug}(\\.\\w+){2}`).test(withoutAddresses)) {
    faults.push("a name with two dots");
  }
  const [first = ""] = said.split("\n");
  for (const kind of ["API", "tools"]) {
    if (
      first.includes(`has no ${kind} connected`) &&
      said.includes(`: its ${kind} (`)
    ) {
      faults.push(`${kind} said to be missing and to be connected`);
    }
  }
  if (role === "task" && /connect_app|app (new|test)|<<'EOF'/.test(said)) {
    faults.push("a step only the chat can take");
  }
  for (const line of said.split("\n")) {
    const handedOn = /ame "([^"]+)" in the needs fence/.exec(line)?.[1];
    const [, named = setting.slug] =
      /(?:connect_app with "|app \w+ )([\w.-]+)/.exec(line) ?? [];
    const refused = [
      handedOn !== undefined &&
        (await refusedOf(setting, "chat", {
          chat: true,
          line,
          named: handedOn,
        })),
      offersIn(line, setting.slug).length > 0 &&
        (await refusedOf(setting, role, { line, named })),
    ];
    for (const answer of refused) {
      if (typeof answer === "string") {
        faults.push(`"${line}" is answered: ${answer}`);
      }
    }
  }
  return faults;
}

beforeEach(() => {
  vi.stubGlobal("fetch", service);
  vi.spyOn(ChatReads, "chatSites").mockImplementation(() => okAsync([...open]));
  const listed = {
    apiGuide: {
      conventions: "Bodies are JSON.",
      endpoints: "- `GET /me`",
      test: "/me",
    },
    authMethods: [{ label: "API token", type: "token" }],
    category: "home",
    description: "A service.",
    tagline: "A service.",
    tier: "listed",
  };
  const entry = (slug: string, more: Record<string, unknown>) => ({
    ...listed,
    domain: `${slug}.example`,
    home: host(`app.${slug}`),
    name: slug,
    slug,
    ...more,
  });
  const server = (slug: string) => ({
    auth: "oauth",
    endpoint: `${host(`mcp.${slug}`)}/mcp`,
    format: "mcp",
    name: slug,
  });
  applyServedAppCatalog({
    entries: [
      ...getAppCatalog(),
      entry(SERVICES.listed, {
        interfaces: [
          server(SERVICES.listed),
          {
            auth: "token",
            endpoint: host(`api.${SERVICES.listed}`),
            format: "openapi",
            keyName: "API token",
            keyPage: "https://plotwise.example/settings/tokens",
            name: "Plotwise API",
          },
        ],
      }),
      entry(SERVICES.barred, {
        barsUserKeys: true,
        interfaces: [server(SERVICES.barred)],
      }),
    ],
    entriesHash: "stand-in",
    revision: new Date().toISOString(),
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  apps = createMemoryAppsConfig();
  resetServedAppCatalog();
  await forgetApps();
});

describe("what a call is told where nothing connected takes it", () => {
  it.each(Object.keys(OWN) as (keyof typeof OWN)[])(
    "offers only what works, for an app set up on its %s",
    async (kind) => {
      const faults: string[] = [];
      for (const setting of settingsOf(kind)) {
        await setUp(setting);
        const told = [];
        for (const reach of ["api", "tools"] as const) {
          for (const role of ["chat", "task"] as const) {
            for (const name of ["", ".api", ".tools", ".nope"].map(
              (way) => `${setting.slug}${way}`,
            )) {
              const found = await reachFor(apps, name, reach, { role });
              const said =
                "refused" in found
                  ? found.refused
                  : await otherWays(apps, found, role);
              if (said !== undefined) {
                told.push({ name, reach, role, said });
              }
            }
          }
        }
        for (const { name, reach, role, said } of told) {
          faults.push(
            ...(await faultsOf(setting, said, role)).map(
              (fault) =>
                `${JSON.stringify(setting)} ${name} ${reach} ${role}: ${fault}`,
            ),
          );
        }
      }
      expect(faults).toEqual([]);
    },
    300_000,
  );
});

it("tries a signed-in server that did not answer again before asking for a sign-in", async () => {
  const slug = SERVICES.listed;
  await setUp({
    further: {},
    own: { kind: "tools", standing: "failed" },
    slug,
  });

  const lastLine = async () => {
    const found = await reachFor(apps, slug, "tools", { role: "chat" });
    return "refused" in found ? found.refused.split("\n").at(-1) : undefined;
  };

  expect(await lastLine()).toMatchInlineSnapshot(
    `"To connect its tools again: \`instrument app test plotwise\`."`,
  );
  apps = { ...apps, oauth: undefined };
  expect(await lastLine()).toMatchInlineSnapshot(
    `"Signed in there, do the work there. Only where the site is signed out or can't do the job: connect_app with "plotwise"; the user signs in."`,
  );
});
