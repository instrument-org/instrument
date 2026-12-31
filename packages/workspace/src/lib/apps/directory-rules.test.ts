// What every directory entry has to get right for Connect to work it, read
// from what the app does with each field. Entries come from people outside
// the team too, so each rule names the slug and what is wrong, and a rule
// is changed only when the code it stands for changes.
import seed from "@instrument-org/directory/catalog-seed.json";
import { isEqual, unique } from "radashi";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { stubPlatform } from "../../test/helpers/stub-platform";

import { macAppWithBundleId } from "../mac-apps/bundled-apps";
import {
  type AppCatalogEntry,
  AppCatalogEntrySchema,
  catalogEntryFinder,
  catalogEntryIconApp,
  type AppStep,
  type CatalogInterface,
  getAppCatalog,
  knownAddressAt,
  serviceManifestFields,
  setAppCatalogCountry,
} from "./catalog";
import { isLoopbackHost, isWebAppAddress } from "./app-address";
import { AppManifestSchema, AppSlugSchema } from "./manifest";
import { catalogOtherWays, listedWay, manifestFor } from "./catalog-setups";
import { onSameSite } from "./same-site";
import { setUpWayIn } from "./set-up";
import { guidePlaceholdersLeft, guideSkeleton } from "./store";
import { catalogKeyPlacement, catalogWayIn, parseAuth } from "./way-in";
import { catalogWays } from "./ways";

// The directory as listed, which is how a Mac reaches it: off the Mac an
// entry reached only through a Mac app is its web app alone.
afterAll(stubPlatform("darwin"));
const entries = getAppCatalog();

/** Every entry's problems under one rule, each as `<slug>: <what is wrong>`. */
function problems(check: (entry: AppCatalogEntry) => string[]): string[] {
  return entries.flatMap((entry) =>
    check(entry).map((problem) => `${entry.slug}: ${problem}`),
  );
}

/** The formats this build reads, and what each reaches. */
const HOSTED_FORMATS = new Set(["graphql", "mcp", "openapi"]);
const KNOWN_FORMATS = new Set([
  ...HOSTED_FORMATS,
  "app-scripts",
  "cli",
  "computer-settings",
  "extension",
  "mac-app",
  "mcp-app",
  "mcp-bundle",
  "mcp-local",
]);

/** Auth placements that put a key on a request, as a setup's `auth.kind`. */
const KEY_KINDS = new Set([
  "basic",
  "bearer",
  "env",
  "header",
  "keys",
  "query",
]);

function isHttps(address: string | undefined): boolean {
  return URL.parse(address ?? "")?.protocol === "https:";
}

function isLoopback(address: string): boolean {
  const url = URL.parse(address);
  return url !== null && isLoopbackHost(url.hostname);
}

/** Whether an interface is a program an installed app ships, named whole. */
function isAppProgram(surface: CatalogInterface): boolean {
  return (
    surface.format === "mcp-app" &&
    surface.bundleId !== undefined &&
    surface.program !== undefined &&
    surface.teamId !== undefined
  );
}

describe("every directory entry", () => {
  it("sets up each way Connect offers into a setup the app accepts, with no chat", () => {
    expect(
      problems((entry) => {
        // The first way, and the others the service's page lists under it.
        const ways = catalogWays(entry);
        const ids = unique([
          undefined,
          ...catalogOtherWays(entry).flatMap(({ id }) =>
            id === "agent" ? [] : [id],
          ),
        ]);
        return ids.flatMap((id) => {
          const label = id ?? "first way";
          let way;
          let candidate;
          try {
            way = setUpWayIn(entry, id);
            if (way.kind === "extension") {
              return [];
            }
            const macApp =
              way.kind === "mac-app" ||
              way.kind === "app-scripts" ||
              way.kind === "computer-settings"
                ? macAppWithBundleId(way.bundleId)
                : undefined;
            if (way.kind === "mac-app" && entry.family !== "apple") {
              return [
                `${label}: only the Mac's own apps are set up on their Mac app`,
              ];
            }
            if (
              (way.kind === "mac-app" ||
                way.kind === "app-scripts" ||
                way.kind === "computer-settings") &&
              macApp === undefined
            ) {
              return [
                `${label}: no server this build ships is for ${way.bundleId}`,
              ];
            }
            candidate = manifestFor(
              entry,
              way,
              serviceManifestFields(entry, {
                anotherAccount: false,
                web: way.kind === "web",
              }),
              macApp,
            );
          } catch (error) {
            return [`${label}: ${String(error)}`];
          }
          if (candidate === undefined) {
            return [
              `${label}: its ${way.kind} way in is handed to a chat (an API needs apiGuide.test)`,
            ];
          }
          const parsed = AppManifestSchema.safeParse(candidate);
          if (!parsed.success) {
            return [`${label}: ${z.prettifyError(parsed.error)}`];
          }
          const manifest = parsed.data;
          const drawnAs = catalogEntryIconApp(entry);
          if (
            manifest.type === "mcp-local" &&
            manifest.macApp !== undefined &&
            drawnAs !== undefined &&
            manifest.macApp !== drawnAs
          ) {
            return [
              `${label}: connected it is drawn as ${manifest.macApp}, and before as ${drawnAs}`,
            ];
          }
          if (
            guidePlaceholdersLeft(manifest, guideSkeleton(manifest, entry))
              .length > 0
          ) {
            return [
              `${label}: its guide is left for a chat to write (an API needs apiGuide)`,
            ];
          }
          const takesKey =
            "auth" in manifest && KEY_KINDS.has(manifest.auth.kind);
          if (id === "token" && !takesKey) {
            return [`token: the key way's setup takes no key`];
          }
          const offered =
            id === undefined ? ways[0] : ways.find((each) => each.id === id);
          if (
            takesKey &&
            offered !== undefined &&
            !offered.steps.some((step) => step.action && "key" in step.action)
          ) {
            return [`${label}: its setup takes a key and no step asks for one`];
          }
          return [];
        });
      }),
    ).toEqual([]);
  });

  it("names only formats this build reads, each with an auth its kind can carry", () => {
    expect(
      problems((entry) =>
        entry.interfaces.flatMap((surface) => {
          const { auth, format, name } = surface;
          if (!KNOWN_FORMATS.has(format)) {
            return [`${name}: no build reads the format "${format}"`];
          }
          if (auth === undefined || format === "cli") {
            return [];
          }
          if (
            [
              "app-scripts",
              "computer-settings",
              "extension",
              "mac-app",
            ].includes(format)
          ) {
            return [`${name}: a ${format} takes no auth (got "${auth}")`];
          }
          if (
            auth === "oauth-client" &&
            format !== "mcp-app" &&
            format !== "mcp-bundle" &&
            format !== "mcp-local"
          ) {
            return [];
          }
          const local =
            format === "mcp-local" ||
            format === "mcp-bundle" ||
            (format === "mcp-app" && surface.program !== undefined);
          try {
            parseAuth(
              local || auth === "none" || auth === "oauth"
                ? auth
                : (catalogKeyPlacement(auth) ?? auth),
              local
                ? "mcp-local"
                : HOSTED_FORMATS.has(format) && format !== "mcp"
                  ? "api"
                  : "mcp",
            );
            return [];
          } catch (error) {
            return [`${name}: ${String(error)}`];
          }
        }),
      ),
    ).toEqual([]);
  });

  it("reaches a hosted interface over https, and one on this computer through its app", () => {
    expect(
      problems((entry) =>
        entry.interfaces.flatMap(({ endpoint, format, name, ...surface }) => {
          if (HOSTED_FORMATS.has(format)) {
            if (endpoint === undefined) {
              return [`${name}: a ${format} interface names no endpoint`];
            }
            if (isLoopback(endpoint)) {
              return [
                `${name}: ${endpoint} is on this computer, which a ${format} interface is not (a server an app serves is an mcp-app, with the steps that start it)`,
              ];
            }
            return isHttps(endpoint)
              ? []
              : [`${name}: ${endpoint} is not https`];
          }
          if (format === "mcp-app") {
            if (endpoint !== undefined) {
              return isLoopback(endpoint)
                ? []
                : [
                    `${name}: an app serves only this computer, not ${endpoint}`,
                  ];
            }
            return isAppProgram({ endpoint, format, name, ...surface })
              ? []
              : [
                  `${name}: an mcp-app names a loopback endpoint or its program whole (bundleId, program, teamId)`,
                ];
          }
          if (
            format === "mcp-bundle" &&
            (surface.bundle === undefined || surface.bundleId === undefined)
          ) {
            return [
              `${name}: an mcp-bundle names its download and its app (bundle, bundleId)`,
            ];
          }
          if (format === "mcp-local" && surface.package === undefined) {
            return [`${name}: an mcp-local names its package`];
          }
          return [];
        }),
      ),
    ).toEqual([]);
  });

  it("says where a key is made and what it is called", () => {
    expect(
      problems((entry) =>
        entry.interfaces.flatMap((surface) => {
          const { auth, keyPage, keySteps, keyName, name } = surface;
          const found: string[] = [];
          if (keyPage !== undefined) {
            if (!isHttps(keyPage)) {
              found.push(`${name}: keyPage ${keyPage} is not https`);
            }
            if (keySteps === undefined) {
              found.push(
                `${name}: keyPage has no keySteps saying what to do there`,
              );
            }
            const placement = catalogKeyPlacement(auth);
            if (placement === undefined || placement === "oauth") {
              found.push(
                `${name}: keyPage goes with an auth a key rides in (got "${auth ?? "none"}")`,
              );
            }
          }
          if (auth?.startsWith("env:") === true && keyName === undefined) {
            found.push(
              `${name}: a key read from ${auth} has no keyName, and there is no page to make it on`,
            );
          }
          return found;
        }),
      ),
    ).toEqual([]);
  });

  // One a build cannot read is dropped without a word (`AppCatalogEntry.api`),
  // and a key card, the first request and the key itself all go by it.
  it("lists an API to add that this build reads whole and can set up", () => {
    const written = new Map(
      z
        .object({
          entries: z.array(
            z.object({ api: z.unknown().optional(), slug: z.string() }),
          ),
        })
        .parse(seed)
        .entries.map(({ api, slug }) => [slug, api]),
    );
    expect(
      problems((entry) => {
        const raw = written.get(entry.slug);
        if (raw === undefined) {
          return [];
        }
        const { api } = entry;
        if (!isEqual(raw, api) || api === undefined) {
          return [
            "api: this build does not read it as written (`CatalogApiSchema`)",
          ];
        }
        const found: string[] = [];
        if (!isHttps(api.endpoint)) {
          found.push(`api: ${api.endpoint} is not https`);
        }
        if (!isHttps(api.keyPage)) {
          found.push(`api: keyPage ${api.keyPage} is not https`);
        }
        const placement = catalogKeyPlacement(api.auth);
        if (placement === undefined || placement === "oauth") {
          found.push(`api: "${api.auth}" places no key this build can send`);
        }
        const at = { type: "web", url: api.endpoint } as const;
        const slug = AppSlugSchema.parse(entry.slug);
        if (listedWay({ manifest: at, slug }, "api") === undefined) {
          found.push("api: the app accepts no setup made from it");
        }
        // Builds from before the field go by the interfaces alone.
        if (
          !isEqual(
            catalogWayIn(entry),
            catalogWayIn({ ...entry, api: undefined }),
          )
        ) {
          found.push("api: it changes how the service is set up first");
        }
        return found;
      }),
    ).toEqual([]);
  });

  it("sends a key only to addresses of the API's own site", () => {
    expect(
      problems((entry) =>
        [...entry.interfaces, ...(entry.api ? [entry.api] : [])].flatMap(
          ({ endpoint = "", hosts = [] }) =>
            hosts.flatMap((host) => {
              const at = URL.parse(host);
              return at?.origin === host &&
                isHttps(host) &&
                onSameSite(at.hostname, endpoint)
                ? []
                : [`${host} is not an https origin of ${endpoint}'s site`];
            }),
        ),
      ),
    ).toEqual([]);
  });

  it("offers no key for a service whose terms bar asking for one", () => {
    expect(
      problems((entry) => {
        const asks =
          entry.api !== undefined ||
          entry.interfaces.some(({ keyPage }) => keyPage !== undefined) ||
          entry.authMethods.some(({ type }) =>
            ["api_key", "app_key", "pat", "token"].includes(type),
          );
        return entry.barsUserKeys && asks
          ? ["barsUserKeys, and it lists a key"]
          : [];
      }),
    ).toEqual([]);
  });

  // Builds read a step whose check or action they do not know as a plain
  // Done step, so a typo there passes every parse and checks nothing.
  it("writes only steps this build reads as written", () => {
    const raw = z
      .object({
        entries: z.array(
          z.object({
            interfaces: z.array(
              z.object({
                steps: z.array(z.record(z.string(), z.unknown())).optional(),
                thenSteps: z
                  .array(z.record(z.string(), z.unknown()))
                  .optional(),
              }),
            ),
            slug: z.string(),
            ways: z
              .array(
                z.object({ steps: z.array(z.record(z.string(), z.unknown())) }),
              )
              .optional(),
          }),
        ),
      })
      .parse(seed);
    const misread = (
      slug: string,
      written: Record<string, unknown>[] | undefined,
      read: AppStep[] | undefined,
    ) =>
      (written ?? []).flatMap((step, index) => {
        const got = read?.[index];
        return ["action", "check", "inApp", "on"].flatMap((field) =>
          step[field] !== undefined &&
          !isEqual(step[field], got?.[field as keyof AppStep])
            ? [
                `${slug}: step "${String(step.text)}" has ${field} this build does not read`,
              ]
            : [],
        );
      });
    expect(
      raw.entries.flatMap((written) => {
        const read = entries.find((entry) => entry.slug === written.slug);
        return [
          ...written.interfaces.flatMap((surface, at) => [
            ...misread(
              written.slug,
              surface.steps,
              read?.interfaces[at]?.steps,
            ),
            ...misread(
              written.slug,
              surface.thenSteps,
              read?.interfaces[at]?.thenSteps,
            ),
          ]),
          ...(written.ways ?? []).flatMap((way, at) =>
            misread(written.slug, way.steps, read?.ways?.[at]?.steps),
          ),
        ];
      }),
    ).toEqual([]);
  });

  // A step with no check is done once the person presses its button, so one
  // that sends them to a page or an app is done before they have done what
  // it asks, unless something after it finds that out: a key, which is tested
  // on arrival, or a program inside the app, which asks for the step again
  // when it does not start (`runAppTest`).
  it("checks each step that sends the person elsewhere, and names the entry's own app", () => {
    expect(
      problems((entry) =>
        entry.interfaces.flatMap((surface) => {
          const steps = surface.steps ?? [];
          const apps = new Set([
            ...(surface.bundleId === undefined ? [] : [surface.bundleId]),
            ...(entry.macBundleIds ?? []),
          ]);
          const takesKey =
            KEY_KINDS.has(
              surface.auth?.startsWith("env:") === true
                ? "env"
                : (catalogKeyPlacement(surface.auth)?.split(":")[0] ?? ""),
            ) || steps.some((step) => step.action && "key" in step.action);
          return steps.flatMap((step) => {
            const found: string[] = [];
            const goes =
              step.action !== undefined &&
              ("open" in step.action || "openApp" in step.action);
            if (
              goes &&
              step.check === undefined &&
              !takesKey &&
              surface.program === undefined
            ) {
              found.push(
                `step "${step.text}" sends the person elsewhere with nothing to check it was done`,
              );
            }
            for (const app of [
              step.check && "app" in step.check ? step.check.app : undefined,
              step.action && "openApp" in step.action
                ? step.action.openApp
                : undefined,
            ]) {
              if (app !== undefined && !apps.has(app)) {
                found.push(
                  `step "${step.text}" names ${app}, which is not the entry's app`,
                );
              }
            }
            return found;
          });
        }),
      ),
    ).toEqual([]);
  });

  // docs/architecture/app-directory-listing.md: featuring is for services
  // where a chat's mistake costs little.
  it("features no service that moves money or holds health records", () => {
    expect(
      problems((entry) =>
        entry.tier === "featured" &&
        (entry.category === "money" || entry.category === "health")
          ? [`a ${entry.category} service is listed, never featured`]
          : [],
      ),
    ).toEqual([]);
  });

  // `getAppCatalog` gives each entry as one country reaches it, so this reads
  // the document.
  it("names a country's site the app can open and recognize", () => {
    expect(
      seed.entries.flatMap((raw) => {
        const entry = AppCatalogEntrySchema.parse(raw);
        const listed = URL.parse(entry.home ?? `https://${entry.domain}`);
        return Object.entries(entry.countries ?? {}).flatMap(
          ([country, { home, signIn }]) => {
            const at = URL.parse(home);
            const found: string[] = [];
            if (!isHttps(home) || !isHttps(signIn ?? home)) {
              found.push("is not on https");
            }
            if (
              at?.host !== listed?.host &&
              at?.host !== entry.domain &&
              knownAddressAt(entry, home) === undefined
            ) {
              found.push(`is at ${at?.origin}, which addresses leaves out`);
            }
            return found.map((what) => `${entry.slug}: ${country} ${what}`);
          },
        );
      }),
    ).toEqual([]);
  });

  it("is the same service at an address whatever the computer's country", () => {
    const abroad = seed.entries
      .map((raw) => AppCatalogEntrySchema.parse(raw))
      .filter((entry) => entry.countries !== undefined);
    const countries = unique(
      abroad.flatMap((entry) => Object.keys(entry.countries ?? {})),
    );
    // A country moves only the services that list it, so only an address on a
    // site one of them is on can come out as another service.
    const site = (url: URL) => url.hostname.split(".").slice(-2).join(".");
    const urlsOf = ({
      addresses: known = [],
      domain,
      home,
      signIn,
    }: AppCatalogEntry) =>
      [`https://${domain}`, home, signIn, ...known].flatMap(
        (address) => URL.parse(address?.replace("*", "example") ?? "") ?? [],
      );
    const sites = new Set(
      abroad
        .flatMap((entry) => [
          ...urlsOf(entry),
          ...Object.values(entry.countries ?? {}).map(
            ({ home }) => new URL(home),
          ),
        ])
        .map(site),
    );
    const addresses = unique(
      entries
        .flatMap(urlsOf)
        .filter((url) => sites.has(site(url)))
        .flatMap((url) => [url.href, `${url.origin}/orders`]),
    );
    expect(addresses).toContain("https://www.amazon.com/orders");
    const servicesAt = () => {
      const entryAt = catalogEntryFinder(getAppCatalog());
      return addresses.map(
        (address) => `${address} ${entryAt(new URL(address))?.slug}`,
      );
    };
    const listed = servicesAt();
    try {
      expect(
        countries.flatMap((country) => {
          setAppCatalogCountry(country);
          return servicesAt()
            .filter((found, at) => found !== listed[at])
            .map((found) => `${country}: ${found}`);
        }),
      ).toEqual([]);
    } finally {
      setAppCatalogCountry(undefined);
    }
  });

  it("has a slug, domain, addresses and bundle ids the app can use", () => {
    const bundleId = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
    expect(
      problems((entry) => {
        const found: string[] = [];
        // A second account is the slug and -2, -3 and on.
        if (!AppSlugSchema.safeParse(`${entry.slug}-99`).success) {
          found.push(
            "its slug, with a second account's suffix, is not an app id",
          );
        }
        const domain = URL.parse(`https://${entry.domain}`);
        if (
          domain?.host !== entry.domain ||
          !entry.domain.includes(".") ||
          entry.domain !== entry.domain.toLowerCase()
        ) {
          found.push(`domain "${entry.domain}" is not a bare lowercase host`);
        }
        for (const known of entry.addresses ?? []) {
          const at = URL.parse(known);
          if (at?.origin !== known || !isWebAppAddress(known)) {
            found.push(
              `address ${known} is not a bare origin on https or the local network`,
            );
          }
          // `*` is one whole label, in front of a host of the vendor's own.
          if (/\*/.test(known.replace(/^https:\/\/\*\.[^.]+\./, ""))) {
            found.push(`address ${known} has a * other than its first label`);
          }
          const other = entries.find(
            (each) =>
              each !== entry &&
              knownAddressAt(each, known.replace("*", "example")),
          );
          if (other !== undefined) {
            found.push(`address ${known} is ${other.slug}'s too`);
          }
        }
        const addresses = {
          accountHome: entry.accountHome?.replace("{account}", "account"),
          addAccount: entry.addAccount,
          docsUrl: entry.docsUrl,
          home: entry.home,
          signIn: entry.signIn,
          ...Object.fromEntries(
            entry.interfaces.flatMap((surface, at) =>
              surface.authorizationEndpoint === undefined
                ? []
                : [
                    [
                      `interfaces[${at}].authorizationEndpoint`,
                      surface.authorizationEndpoint,
                    ],
                  ],
            ),
          ),
        };
        for (const [field, address] of Object.entries(addresses)) {
          if (address !== undefined && !isHttps(address)) {
            found.push(`${field} ${address} is not https`);
          }
        }
        if (
          entry.accountHome !== undefined &&
          !entry.accountHome.includes("{account}")
        ) {
          found.push("accountHome has no {account}");
        }
        for (const id of [
          ...(entry.macBundleIds ?? []),
          ...entry.interfaces.flatMap((surface) => surface.bundleId ?? []),
        ]) {
          if (!bundleId.test(id)) {
            found.push(`${id} is not a bundle identifier`);
          }
        }
        return found;
      }),
    ).toEqual([]);
  });
});
