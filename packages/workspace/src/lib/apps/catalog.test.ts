import { afterEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { serveRegisteredClient } from "../../test/helpers/serve-registered-client";
import {
  appCatalogEntriesHash,
  catalogApi,
  catalogApiHosts,
  catalogApiSignInClient,
  catalogKeyHelp,
  builtInAppCatalogRevision,
  catalogEntryAt,
  catalogEntryForApp,
  catalogEntryIconApp,
  catalogInterfaceLacksClient,
  catalogRelayedSignIn,
  getAppCatalog,
  isListedAddress,
  isWebsiteEntry,
  resetServedAppCatalog,
  isOfferedOn,
  isPackageInDirectory,
  searchAppCatalog,
  applyServedAppCatalog,
  setAppCatalogCountry,
  searchAppCatalogByMeaning,
} from "./catalog";
import seed from "@instrument-org/directory/catalog-seed.json";
import { catalogWayIn } from "./way-in";

const asked = vi.hoisted(() => ({
  bodies: [] as { questions: Record<string, unknown> }[],
  refuseOver: Number.POSITIVE_INFINITY,
  refuseWith: undefined as string | undefined,
}));
vi.mock("../decision-model", () => ({
  askDecisionModel: ({
    body,
  }: {
    body: { questions: Record<string, unknown> };
  }) => {
    asked.bodies.push(body);
    const slugs = Object.keys(body.questions);
    if (
      slugs.length > asked.refuseOver ||
      (asked.refuseWith !== undefined && slugs.includes(asked.refuseWith))
    ) {
      return Promise.reject(
        new Error("The model could not accept this request."),
      );
    }
    return Promise.resolve({
      ms: 1,
      provider: "test",
      response: {
        answers: Object.fromEntries(
          slugs.map((slug) => [
            slug,
            {
              noul: slug === "netflix" ? 0.95 : slug === "hulu" ? 0.9 : 0.1,
              type: "noul",
            },
          ]),
        ),
        model: "test",
      },
    });
  },
}));

describe("searchAppCatalogByMeaning", () => {
  afterEach(() => {
    asked.bodies = [];
    asked.refuseOver = Number.POSITIVE_INFINITY;
    asked.refuseWith = undefined;
  });

  it("asks about every service a person browses, in requests the model accepts", async () => {
    // What the model was seen to refuse: one request for the whole directory.
    asked.refuseOver = 500;
    const found = await searchAppCatalogByMeaning("watch movies tonight", {
      activity: { purpose: "app-search", surface: "apps" },
      configs: [],
    });

    expect(found.map((entry) => entry.slug)).toEqual(["netflix", "hulu"]);
    expect(asked.bodies.length).toBeGreaterThan(1);
    const about = asked.bodies.flatMap((body) => Object.keys(body.questions));
    expect(about.toSorted()).toEqual(
      getAppCatalog()
        .filter((entry) => entry.tier !== "hidden" && isOfferedOn(entry))
        .map((entry) => entry.slug)
        .toSorted(),
    );
  });

  it("offers what the parts that answered found when one part fails", async () => {
    const browsed = getAppCatalog().filter(
      (entry) => entry.tier !== "hidden" && isOfferedOn(entry),
    );
    const first = browsed[0]?.slug ?? "";
    asked.refuseWith = first;
    const found = await searchAppCatalogByMeaning("watch movies tonight", {
      activity: { purpose: "app-search", surface: "apps" },
      configs: [],
    });

    const failed = new Set(
      asked.bodies
        .map((body) => Object.keys(body.questions))
        .find((slugs) => slugs.includes(first)),
    );
    expect(failed.size).toBeGreaterThan(0);
    expect(found.map((entry) => entry.slug)).toEqual(
      ["netflix", "hulu"].filter((slug) => !failed.has(slug)),
    );
  });
});

describe("catalogEntryAt", () => {
  it.each([
    ["https://mail.google.com", "gmail"],
    ["https://mail.google.com/mail/u/1/", "gmail"],
    ["https://mail.google.com/mail/?authuser=name%40example.com", "gmail"],
    ["https://calendar.google.com/calendar/r", "google-calendar"],
    ["https://docs.google.com/document/d/abc/edit", "google-docs"],
    ["https://docs.google.com/spreadsheets/d/abc/edit", "google-sheets"],
    ["https://docs.google.com/presentation/d/abc/edit", "google-slides"],
    ["https://docs.google.com/forms/d/abc/edit", "google-forms"],
    ["https://docs.google.com/spreadsheetsfoo", undefined],
    ["https://example.invalid/", undefined],
  ])("finds %s as %s", (address, slug) => {
    expect(catalogEntryAt(address)?.slug).toBe(slug);
  });
});

describe("catalogEntryForApp", () => {
  it("finds a second account by the site it is on, whatever its slug", () => {
    expect(
      catalogEntryForApp("gmail-personal", {
        type: "web",
        url: "https://mail.google.com/mail/u/1/",
      })?.slug,
    ).toBe("gmail");
  });

  it("takes the service a manifest names over its slug", () => {
    expect(
      catalogEntryForApp("notion", { service: "gmail", type: "web" })?.slug,
    ).toBe("gmail");
  });
});

describe("a service's own site for a country", () => {
  const store = {
    addAccount: "https://www.seedhouse.example/accounts/add",
    addresses: ["https://www.seedhouse-de.example"],
    category: "shopping",
    countries: {
      DE: {
        home: "https://www.seedhouse-de.example/konto",
        signIn: "https://www.seedhouse-de.example/anmelden",
      },
      FR: { home: "https://www.seedhouse.example/fr/" },
    },
    description: "Sells seeds.",
    domain: "seedhouse.example",
    home: "https://www.seedhouse.example/account",
    interfaces: [],
    name: "Seedhouse",
    signIn: "https://www.seedhouse.example/login",
    slug: "seedhouse",
    tagline: "Seed orders.",
    tier: "listed",
  };

  function reachedFrom(country: string | undefined) {
    applyServedAppCatalog({ ...seed, entries: [...seed.entries, store] });
    setAppCatalogCountry(country);
    return getAppCatalog().find(({ slug }) => slug === "seedhouse");
  }

  afterEach(() => {
    setAppCatalogCountry(undefined);
    resetServedAppCatalog();
  });

  it("is where a computer set to that country opens and signs in", () => {
    const entry = reachedFrom("DE");
    expect(entry).toMatchObject(store.countries.DE);
    // The other country's page for a second account.
    expect(entry).not.toHaveProperty("addAccount");
  });

  it("is signed in to from its home where no sign-in page is named", () => {
    const entry = reachedFrom("FR");
    expect(entry?.home).toBe(store.countries.FR.home);
    expect(entry).not.toHaveProperty("signIn");
  });

  it.each([undefined, "JP"])("leaves the entry as listed for %s", (country) => {
    expect(reachedFrom(country)).toMatchObject({
      addAccount: store.addAccount,
      home: store.home,
      signIn: store.signIn,
    });
  });

  it("is recognized from any country, as the listed site is", () => {
    for (const country of ["DE", "JP"]) {
      reachedFrom(country);
      for (const host of [
        "www.seedhouse.example",
        "www.seedhouse-de.example",
      ]) {
        expect(catalogEntryAt(`https://${host}/orders`)?.slug).toBe(
          "seedhouse",
        );
      }
    }
  });
});

describe("a service's API beside its other ways in", () => {
  const api = {
    adds: "Set reminders on plots",
    auth: "token",
    conventions: "Bodies are JSON.",
    endpoint: "https://api.plotwise.example",
    endpoints: "- `GET /plots`",
    hosts: ["https://uploads.plotwise.example"],
    keyName: "plot token",
    keyPage: "https://plotwise.example/settings/tokens",
    keySteps: "Choose New token.",
    test: { path: "/me" },
  };

  function serve(fields: Record<string, unknown>) {
    applyServedAppCatalog({
      ...seed,
      entries: [
        ...seed.entries,
        {
          category: "home",
          description: "Runs a community garden.",
          domain: "plotwise.example",
          interfaces: [
            {
              auth: "token",
              endpoint: "https://mcp.plotwise.example",
              format: "mcp",
              keyPage: "https://plotwise.example/settings/server-tokens",
              name: "Plotwise MCP",
            },
          ],
          name: "Plotwise",
          slug: "plotwise",
          tagline: "Community garden plots.",
          tier: "listed",
          ...fields,
        },
      ],
    });
    return getAppCatalog().find(({ slug }) => slug === "plotwise");
  }

  afterEach(() => {
    resetServedAppCatalog();
  });

  it("costs only itself where this build cannot read it", () => {
    const entry = serve({ api: { ...api, test: "/me" } });
    expect(entry).toMatchObject({ name: "Plotwise" });
    expect(entry && catalogApi(entry)).toBeUndefined();
  });

  it("is none where the service's terms bar asking for keys", () => {
    const entry = serve({ api, barsUserKeys: true });
    expect(entry && catalogApi(entry)).toBeUndefined();
  });

  it("lists its other addresses for the API at its origin alone", () => {
    const entry = serve({ api });
    expect(entry && catalogApiHosts(entry, `${api.endpoint}/v2`)).toEqual(
      api.hosts,
    );
    expect(
      entry && catalogApiHosts(entry, "https://mcp.plotwise.example"),
    ).toEqual([]);
  });

  it.each([
    ["plotwise.api", api.endpoint, api.keyPage],
    [
      "plotwise",
      "https://mcp.plotwise.example",
      "https://plotwise.example/settings/server-tokens",
    ],
    ["plotwise", "https://plotwise.invalid", undefined],
  ])("says where the key for %s at %s is made", (slug, endpoint, page) => {
    serve({ api });
    expect(catalogKeyHelp(slug, endpoint)?.page).toBe(page);
  });
});

describe("Google's REST APIs", () => {
  const apis = [
    ["gmail", "https://gmail.googleapis.com/gmail/v1", "/users/me/profile"],
    [
      "google-calendar",
      "https://www.googleapis.com/calendar/v3",
      "/users/me/calendarList?maxResults=1",
    ],
    [
      "google-drive",
      "https://www.googleapis.com/drive/v3",
      "/about?fields=user",
    ],
    [
      "google-docs",
      "https://docs.googleapis.com/v1",
      "/documents/195j9eDD3ccgjQRttHhJPymLJUCOUjs-jmwTrekvdjFE",
    ],
    [
      "google-sheets",
      "https://sheets.googleapis.com/v4",
      "/spreadsheets/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
    ],
    [
      "google-slides",
      "https://slides.googleapis.com/v1",
      "/presentations/1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc",
    ],
  ] as const;
  const entry = (slug: string) => {
    const found = getAppCatalog().find((candidate) => candidate.slug === slug);
    if (!found) {
      throw new Error(`No ${slug} in the directory`);
    }
    return found;
  };

  afterEach(() => {
    resetServedAppCatalog();
  });

  // Google has not verified the client, so it is served only to admins.
  it.each(apis)(
    "leaves %s off its API without the client",
    (slug, endpoint) => {
      expect(catalogWayIn(entry(slug)).kind).not.toBe("api");
      expect(
        catalogApiSignInClient(slug, {
          service: slug,
          type: "api",
          url: endpoint,
        }),
      ).toBeUndefined();
    },
  );

  it.each(apis)(
    "signs %s in to its API with the client",
    (slug, endpoint, test) => {
      serveRegisteredClient(slug, "google-client");
      expect(catalogWayIn(entry(slug))).toEqual({
        auth: "oauth",
        endpoint,
        kind: "api",
        test,
      });
    },
  );

  it("asks Google for each product's own scopes and a refresh token", () => {
    const slugs = apis.map(([slug]) => slug);
    serveRegisteredClient(slugs, "google-client");
    expect(
      apis.map(([slug, url]) =>
        catalogApiSignInClient(slug, { service: slug, type: "api", url }),
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "authorizationEndpoint": "https://accounts.google.com/o/oauth2/v2/auth",
          "authorizationParams": {
            "access_type": "offline",
            "prompt": "consent",
          },
          "clientId": "google-client",
          "scope": "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
          "service": "gmail",
        },
        {
          "authorizationEndpoint": "https://accounts.google.com/o/oauth2/v2/auth",
          "authorizationParams": {
            "access_type": "offline",
            "prompt": "consent",
          },
          "clientId": "google-client",
          "scope": "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.freebusy",
          "service": "google-calendar",
        },
        {
          "authorizationEndpoint": "https://accounts.google.com/o/oauth2/v2/auth",
          "authorizationParams": {
            "access_type": "offline",
            "prompt": "consent",
          },
          "clientId": "google-client",
          "scope": "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
          "service": "google-drive",
        },
        {
          "authorizationEndpoint": "https://accounts.google.com/o/oauth2/v2/auth",
          "authorizationParams": {
            "access_type": "offline",
            "prompt": "consent",
          },
          "clientId": "google-client",
          "scope": "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/documents",
          "service": "google-docs",
        },
        {
          "authorizationEndpoint": "https://accounts.google.com/o/oauth2/v2/auth",
          "authorizationParams": {
            "access_type": "offline",
            "prompt": "consent",
          },
          "clientId": "google-client",
          "scope": "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets",
          "service": "google-sheets",
        },
        {
          "authorizationEndpoint": "https://accounts.google.com/o/oauth2/v2/auth",
          "authorizationParams": {
            "access_type": "offline",
            "prompt": "consent",
          },
          "clientId": "google-client",
          "scope": "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/presentations",
          "service": "google-slides",
        },
      ]
    `);
  });
});

describe("HubSpot's and Asana's MCP sign-in", () => {
  const servers = [
    ["hubspot", "https://mcp.hubspot.com"],
    ["asana", "https://mcp.asana.com/v2/mcp"],
  ] as const;
  const entry = (slug: string) => {
    const found = getAppCatalog().find((candidate) => candidate.slug === slug);
    if (!found) {
      throw new Error(`No ${slug} in the directory`);
    }
    return found;
  };

  afterEach(() => {
    resetServedAppCatalog();
  });

  it.each([
    [
      "hubspot",
      "https://mcp.hubspot.com",
      "a91d9efc-35bf-45ce-b216-da9315e324c4",
    ],
    ["asana", "https://mcp.asana.com/v2/mcp", "1219780662598165"],
  ])(
    "signs %s in to its MCP server with the directory's own client",
    (slug, endpoint, clientId) => {
      expect(catalogWayIn(entry(slug))).toMatchObject({
        endpoint,
        kind: "mcp",
      });
      expect(catalogRelayedSignIn(endpoint)).toMatchObject({
        clientId,
        tokenExchange: "api",
      });
    },
  );

  it.each(servers)(
    "signs %s in to its MCP server with the client and the API token route",
    (slug, endpoint) => {
      serveRegisteredClient(slug, `${slug}-client`);
      expect(catalogWayIn(entry(slug))).toMatchObject({
        endpoint,
        kind: "mcp",
      });
      expect(catalogRelayedSignIn(endpoint)).toEqual({
        authorizationParams: undefined,
        clientId: `${slug}-client`,
        scope: undefined,
        service: slug,
        tokenExchange: "api",
      });
    },
  );
});

describe("a service that takes only clients it approved", () => {
  const surfaces = getAppCatalog().flatMap((entry) =>
    entry.interfaces.map((surface) => ({ entry, surface })),
  );

  it.each(
    surfaces.filter(({ surface }) => catalogInterfaceLacksClient(surface)),
  )(
    "says why for $entry.slug, and has another way in",
    ({ entry, surface }) => {
      expect(surface.approval?.why).toBeTruthy();
      expect(catalogWayIn(entry).kind).not.toBe("mcp");
    },
  );

  it("signs in with the metadata document where the vendor reads it", () => {
    applyServedAppCatalog({
      ...seed,
      entries: seed.entries.map((entry) =>
        entry.slug === "zoom"
          ? {
              ...entry,
              interfaces: [
                {
                  auth: "oauth-client",
                  clientDocument: true,
                  endpoint: "https://mcp.zoom.us/mcp",
                  format: "mcp",
                  name: "Zoom MCP server",
                },
              ],
            }
          : entry,
      ),
    });
    const zoom = getAppCatalog().find((entry) => entry.slug === "zoom");
    expect(zoom && catalogWayIn(zoom)).toEqual({
      endpoint: "https://mcp.zoom.us/mcp",
      kind: "mcp",
    });
    expect(catalogRelayedSignIn("https://mcp.zoom.us/mcp")).toBeUndefined();
    resetServedAppCatalog();
  });
});

describe("Microsoft Graph's sign-in", () => {
  const graph = "https://graph.microsoft.com/v1.0";
  const entry = (slug: string) => {
    const found = getAppCatalog().find((candidate) => candidate.slug === slug);
    if (!found) {
      throw new Error(`No ${slug} in the directory`);
    }
    return found;
  };

  afterEach(() => {
    resetServedAppCatalog();
  });

  // Teams' client is served only to admins; everyone else keeps the web.
  it("leaves teams on the web without the client", () => {
    expect(catalogWayIn(entry("teams")).kind).toBe("web");
    expect(
      catalogApiSignInClient("teams", {
        service: "teams",
        type: "api",
        url: graph,
      }),
    ).toBeUndefined();
  });

  it.each(["outlook", "onedrive"])(
    "signs %s in to Graph with the directory's own client",
    (slug) => {
      expect(catalogWayIn(entry(slug)).kind).toBe("api");
      expect(
        catalogApiSignInClient(slug, {
          service: slug,
          type: "api",
          url: graph,
        })?.clientId,
      ).toBe("eb827d4c-f05a-4857-be47-496124fa5c50");
    },
  );

  it.each(["outlook", "onedrive", "teams"])(
    "signs %s in to Graph with the client",
    (slug) => {
      serveRegisteredClient(slug, "microsoft-client");
      expect(catalogWayIn(entry(slug))).toEqual({
        auth: "oauth",
        endpoint: graph,
        kind: "api",
        test: "/me",
      });
    },
  );

  it("gives each product of one API its own scopes and relay route", () => {
    serveRegisteredClient(["outlook", "onedrive", "teams"], "microsoft-client");
    const signIns = ["outlook", "onedrive", "teams"].map((service) =>
      catalogApiSignInClient(`${service}-2`, {
        service,
        type: "api",
        url: `${graph}/`,
      }),
    );
    expect(signIns).toMatchInlineSnapshot(`
      [
        {
          "authorizationEndpoint": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
          "authorizationParams": {
            "prompt": "select_account",
          },
          "clientId": "microsoft-client",
          "scope": "offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite",
          "service": "outlook",
        },
        {
          "authorizationEndpoint": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
          "authorizationParams": {
            "prompt": "select_account",
          },
          "clientId": "microsoft-client",
          "scope": "offline_access User.Read Files.ReadWrite.All",
          "service": "onedrive",
        },
        {
          "authorizationEndpoint": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
          "authorizationParams": {
            "prompt": "select_account",
          },
          "clientId": "microsoft-client",
          "scope": "offline_access User.Read Chat.ReadWrite ChatMessage.Send Team.ReadBasic.All Channel.ReadBasic.All ChannelMessage.Send",
          "service": "teams",
        },
      ]
    `);
  });
});

describe("an entry only its web app's path matches", () => {
  // Builds before homePathOnly drop the field and give the entry its whole
  // host; they require authMethods, so an entry without it is one they skip.
  it("leaves out authMethods, so builds that can't read it skip it", () => {
    const pathOnly = seed.entries.filter((entry) => "homePathOnly" in entry);
    expect(pathOnly.length).toBeGreaterThan(0);
    expect(
      pathOnly
        .filter((entry) => "authMethods" in entry)
        .map((entry) => entry.slug),
    ).toEqual([]);
  });
});

describe("the assembled seed's entriesHash", () => {
  it("is the one catalog.ts works out", () => {
    expect(appCatalogEntriesHash(seed.entries)).toBe(seed.entriesHash);
  });
});

describe("applyServedAppCatalog", () => {
  afterEach(resetServedAppCatalog);

  const later = new Date(
    Date.parse(builtInAppCatalogRevision()) + 1000,
  ).toISOString();
  const slack = seed.entries.find((entry) => entry.slug === "slack");

  it("uses a served directory as new as the built-in one", () => {
    expect(
      applyServedAppCatalog({
        entries: [{ ...slack, tagline: "Served." }],
        entriesHash: "",
        revision: later,
      }),
    ).toBe("used");
    expect(getAppCatalog().map((entry) => entry.tagline)).toEqual(["Served."]);
  });

  it("tells readers of a served copy only when its entries differ from the ones in use", () => {
    const published = vi.spyOn(publisher, "publish");
    const document = {
      entries: [{ ...slack, tagline: "Served." }],
      entriesHash: "",
      revision: later,
    };
    expect(applyServedAppCatalog(document)).toBe("used");
    expect(applyServedAppCatalog(document)).toBe("used");
    expect(
      published.mock.calls.filter(([topic]) => topic === "app.catalogChanged"),
    ).toHaveLength(1);
    published.mockRestore();
  });

  it("refuses one older than the built-in, which would undo it", () => {
    expect(
      applyServedAppCatalog({
        entries: [slack],
        entriesHash: "",
        revision: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe("older");
    expect(getAppCatalog()).toHaveLength(seed.entries.length);
  });

  // A release build is a shallow clone, whose revision is the release
  // commit's time, so the directory it shipped comes back served as older.
  it("reads a served copy of the built-in entries as the same, whatever its revision", () => {
    expect(
      applyServedAppCatalog({
        entries: seed.entries,
        entriesHash: seed.entriesHash,
        revision: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe("same");
  });

  // The API serves an account's copy under the directory's own hash, so a
  // release build, whose revision is later than the served one, still takes
  // the sign-in client laid over the entries it shipped.
  it("uses an account's copy of the built-in entries, whatever its revision", () => {
    expect(
      applyServedAppCatalog({
        entries: seed.entries.map((entry) =>
          entry.slug === "slack" ? { ...entry, tagline: "Served." } : entry,
        ),
        entriesHash: seed.entriesHash,
        revision: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe("used");
    expect(
      getAppCatalog().find((entry) => entry.slug === "slack")?.tagline,
    ).toBe("Served.");
  });

  // The served seed reaches every build installed, older ones included, so a
  // field added to an entry must leave it readable by a build that predates it.
  it("reads an entry with a field this build does not know, leaving the field out", () => {
    expect(
      applyServedAppCatalog({
        entries: [{ ...slack, aFieldFromLater: ["x"], tagline: "Served." }],
        entriesHash: "",
        revision: later,
      }),
    ).toBe("used");
    expect(getAppCatalog()).toEqual([
      expect.not.objectContaining({ aFieldFromLater: expect.anything() }),
    ]);
    expect(getAppCatalog()[0]?.tagline).toBe("Served.");
  });

  it("keeps the built-in entry for one this build cannot read, and drops one it has no copy of", () => {
    expect(
      applyServedAppCatalog({
        entries: [
          { ...slack, category: "a-category-from-later" },
          { slug: "unknown-later", tier: "featured" },
        ],
        entriesHash: "",
        revision: later,
      }),
    ).toBe("used");
    expect(getAppCatalog().map((entry) => entry.category)).toEqual([
      slack?.category,
    ]);
  });

  it.each([
    [{}],
    [{ entries: [], entriesHash: "", revision: later }],
    ["<html>"],
  ])("refuses %j", (document) => {
    expect(applyServedAppCatalog(document)).toBe("unreadable");
    expect(getAppCatalog()).toHaveLength(seed.entries.length);
  });
});

describe("a service added as a Chrome extension", () => {
  afterEach(resetServedAppCatalog);

  const extensionRows = seed.entries.filter((entry) =>
    entry.interfaces.some((surface) => surface.format === "extension"),
  );

  it.each(extensionRows.map((entry) => [entry.slug, entry] as const))(
    "%s is reached only through its extension",
    (_slug, raw) => {
      const entry = getAppCatalog().find(({ slug }) => slug === raw.slug);
      expect(entry && catalogWayIn(entry)).toEqual({
        desktopApp: expect.any(Boolean),
        kind: "extension",
        storeId: expect.stringMatching(/^[a-p]{32}$/),
      });
    },
  );

  it("lists the password managers, marking the ones whose desktop app pairs", () => {
    expect(
      getAppCatalog().flatMap((entry) => {
        const way = catalogWayIn(entry);
        return way.kind === "extension"
          ? [`${entry.slug} ${way.storeId}${way.desktopApp ? " desktop" : ""}`]
          : [];
      }),
    ).toMatchInlineSnapshot(`
      [
        "1password aeblfdkhhhdcdjpifhhbdiojplfjncoa desktop",
        "bitwarden nngceckbapebfimnlniiiahkandclblb desktop",
        "dashlane fdjamakpfbbddfjaooikfcpapjohcfmg",
        "enpass kmcfomidfpdkfieipokbalgegidffkal desktop",
        "lastpass hdokiejnpimakedhajhdlcegeplioahd",
        "nordpass eiaeiblijfjekdanodkjadfinkhbfgcd",
        "proton-pass ghmbeldphafepmbegfdlkpapadhbakde desktop",
      ]
    `);
  });

  // An older build reads `format: "extension"` as any other interface and
  // would set the service up as a website, so these rows sit in a category
  // older builds do not know, which makes them drop the row.
  it("keeps every such row in Passwords, which older builds drop", () => {
    expect(new Set(extensionRows.map((entry) => entry.category))).toEqual(
      new Set(["passwords"]),
    );
  });

  it("reads a served row's store id and desktop app", () => {
    const later = new Date(
      Date.parse(builtInAppCatalogRevision()) + 1000,
    ).toISOString();
    expect(
      applyServedAppCatalog({
        entries: [
          {
            category: "passwords",
            description: "",
            domain: "example.com",
            interfaces: [
              {
                desktopApp: true,
                format: "extension",
                name: "Chrome extension",
                storeId: "abcdefghijklmnopabcdefghijklmnop",
              },
            ],
            name: "Example Pass",
            slug: "example-pass",
            tagline: "",
            tier: "listed",
          },
        ],
        entriesHash: "",
        revision: later,
      }),
    ).toBe("used");
    const [entry] = getAppCatalog();
    expect(entry && catalogWayIn(entry)).toEqual({
      desktopApp: true,
      kind: "extension",
      storeId: "abcdefghijklmnopabcdefghijklmnop",
    });
  });
});

describe("a service offering its Chrome extension beside its way in", () => {
  afterEach(resetServedAppCatalog);

  const offering = () =>
    getAppCatalog().filter((entry) => entry.browserExtension !== undefined);

  it("lists the rows that offer one, each still reached its own way", () => {
    expect(
      offering().map(
        (entry) =>
          `${entry.slug} ${entry.browserExtension?.storeId} ${catalogWayIn(entry).kind}${isWebsiteEntry(entry) ? " website" : ""}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "grammarly kbfnbcaeplbcioakkpcpgfkobkghlhen web website",
        "rakuten chhjbpecpncaggjpdakmflnfcopglcmi web website",
      ]
    `);
  });

  // Builds before `format: "extension"` count a row with any interface as
  // no website, and later ones reach a row with that interface only
  // through it: the extension stays out of `interfaces` so neither changes.
  it("keeps the extension out of the row's interfaces", () => {
    for (const entry of offering()) {
      expect(
        entry.interfaces.some(({ format }) => format === "extension"),
      ).toBe(false);
    }
  });

  it("reads a served row's extension and drops one with a bad store id", () => {
    const later = new Date(
      Date.parse(builtInAppCatalogRevision()) + 1000,
    ).toISOString();
    const row = {
      category: "notes",
      description: "",
      domain: "example.com",
      interfaces: [],
      name: "Example Writer",
      slug: "example-writer",
      tagline: "",
      tier: "listed",
    };
    expect(
      applyServedAppCatalog({
        entries: [
          {
            ...row,
            browserExtension: {
              description: "Get suggestions as you type.",
              storeId: "abcdefghijklmnopabcdefghijklmnop",
            },
          },
          {
            ...row,
            browserExtension: { description: "", storeId: "not-an-id" },
            slug: "example-bad",
          },
        ],
        entriesHash: "",
        revision: later,
      }),
    ).toBe("used");
    const entries = getAppCatalog();
    expect(entries.map(({ slug }) => slug)).toEqual(["example-writer"]);
    const [entry] = entries;
    expect(entry && catalogWayIn(entry)).toEqual({
      kind: "web",
      url: "https://example.com",
    });
    expect(entry?.browserExtension).toEqual({
      description: "Get suggestions as you type.",
      storeId: "abcdefghijklmnopabcdefghijklmnop",
    });
  });
});

describe("the Mac app an entry is drawn as", () => {
  const entry = (slug: string) => {
    const found = getAppCatalog().find((each) => each.slug === slug);
    if (!found) {
      throw new Error(`no entry ${slug}`);
    }
    return found;
  };

  it.each([
    // The Mac's own app.
    ["apple-notes", "com.apple.Notes"],
    // The Mac's own app, reached through the server inside it.
    ["apple-keynote", "com.apple.Keynote"],
    // Reached only through the server inside its app.
    ["proxyman", "com.proxyman.NSProxy"],
    // Reached only through its command, which names no app of its own.
    ["obsidian", "md.obsidian"],
    // A service with a site, whatever Mac apps read it or serve it besides.
    ["gmail", undefined],
    ["figma", undefined],
  ])("draws %s as %s", (slug, bundleId) => {
    expect(catalogEntryIconApp(entry(slug))).toBe(bundleId);
  });
});

describe("what the directory offers on each platform", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const entry = (slug: string) => {
    const found = getAppCatalog().find((each) => each.slug === slug);
    if (!found) {
      throw new Error(`no entry ${slug}`);
    }
    return found;
  };
  const on = (platform: NodeJS.Platform) => {
    vi.stubGlobal("process", { ...process, platform });
  };

  it.each([
    // Apple's own app, on iCloud's page off the Mac.
    ["apple-notes", true],
    // Apple's own app with no web app.
    ["apple-messages", false],
    // A program inside a Mac app, with the service's web app.
    ["day-one", true],
    // A program inside a Mac app, and nothing else.
    ["bear", false],
    // A program inside a Mac app, with scripts for the same app after it.
    ["things", false],
    // A server its app serves, found by the bundle id macOS knows the app by.
    ["logseq", false],
    // A server its app serves, found by the server answering.
    ["paper", true],
    // A hosted server beside the server its Mac app serves.
    ["figma", true],
    ["gmail", true],
  ])("offers %s off the Mac: %s", (slug, offered) => {
    on("win32");
    expect(isOfferedOn(entry(slug))).toBe(offered);
    on("darwin");
    expect(isOfferedOn(entry(slug))).toBe(true);
  });

  it("reaches a server its app serves off the Mac, where only its Mac steps open the app", () => {
    on("darwin");
    const onMac = catalogWayIn(entry("paper"));
    on("win32");
    expect(onMac.kind).not.toBe("web");
    expect(catalogWayIn(entry("paper"))).toEqual(onMac);
  });

  it("reaches Apple's own app on the Mac and its iCloud page elsewhere", () => {
    on("darwin");
    expect(catalogWayIn(entry("apple-notes")).kind).toBe("mac-app");
    expect(catalogEntryAt("https://www.icloud.com/notes")?.slug).toBe("icloud");
    on("win32");
    expect(catalogWayIn(entry("apple-notes"))).toEqual({
      kind: "web",
      url: "https://www.icloud.com/notes",
    });
    expect(catalogEntryAt("https://www.icloud.com/notes")?.slug).toBe(
      "apple-notes",
    );
  });

  // The directory's text is data, which the no-os-words lint never reads.
  it("speaks of no Mac as the person's own in an entry offered off it", () => {
    on("win32");
    const saysMac = getAppCatalog()
      .filter((each) => isOfferedOn(each))
      .filter((each) =>
        [
          each.name,
          each.tagline,
          each.benefit,
          each.description,
          ...(each.examples ?? []),
          ...each.interfaces.map((surface) => surface.limits),
        ].some(
          (text) =>
            text !== undefined &&
            /\b(?:[Tt]his|[Yy]our) Mac\b|\bthe Mac['’]s\b|\bmacOS\b/.test(text),
        ),
      )
      .map(({ slug }) => slug);
    expect(saysMac).toEqual([]);
  });

  it("leaves an entry with no way off the Mac out of a search there", () => {
    on("win32");
    expect(searchAppCatalog("imessage").map(({ slug }) => slug)).not.toContain(
      "apple-messages",
    );
    expect(
      searchAppCatalog("apple reminders").map(({ slug }) => slug),
    ).toContain("apple-reminders");
  });
});

describe("isPackageInDirectory", () => {
  it("knows the directory's package at any version, and no other registry's of that name", () => {
    expect(
      isPackageInDirectory({ package: "airmail-mcp@1.0.0", runtime: "node" }),
    ).toBe(true);
    expect(
      isPackageInDirectory({ package: "airmail-mcp", runtime: "python" }),
    ).toBe(false);
    expect(
      isPackageInDirectory({ package: "airmail-mcps", runtime: "node" }),
    ).toBe(false);
  });
});

describe("isListedAddress", () => {
  const entry = (slug: string) =>
    getAppCatalog().find((each) => each.slug === slug);

  it.each([
    ["its server", "asana", "https://mcp.asana.com/v2/mcp", true],
    ["its API", "asana", "https://app.asana.com/api/1.0", true],
    [
      "a further host of its API",
      "github",
      "https://uploads.github.com/repos",
      true,
    ],
    [
      "one that only starts like it",
      "asana",
      "https://app.asana.com.evil.example",
      false,
    ],
    ["another of the service's", "asana", "https://status.asana.com", false],
    [
      "an account's own",
      "shopify",
      "https://corner-shop.myshopify.com/admin",
      true,
    ],
    [
      "one with more before the account's",
      "shopify",
      "https://evil.example.corner-shop.myshopify.com",
      false,
    ],
    [
      "an account's own, unencrypted",
      "shopify",
      "http://corner-shop.myshopify.com",
      false,
    ],
    ["any of a service not listed", "none", "https://api.example.com", false],
  ])("%s", (_, slug, address, expected) => {
    expect(isListedAddress(entry(slug), address)).toBe(expected);
  });
});
