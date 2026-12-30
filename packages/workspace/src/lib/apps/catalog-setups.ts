import { omit } from "radashi";

import { type MacAppDefinition } from "../mac-apps/tool";
import { ownWayId } from "./app-ways";
import {
  type AppCatalogEntry,
  type AppWay,
  type CatalogApi,
  catalogApi,
  catalogEntryForApp,
  catalogEntryIconApp,
  knownAddressAt,
  serviceManifestFields,
} from "./catalog";
import { type AppManifest, AppManifestSchema } from "./manifest";
import { describeLocalLaunch } from "./mcp/local-server";
import { type AppInfo, guidePlaceholdersLeft, guideSkeleton } from "./store";
import { catalogWays } from "./ways";
import {
  catalogKeyPlacement,
  catalogKeyWayIn,
  catalogWayIn,
  type CatalogWayIn,
  parseAuth,
} from "./way-in";

// What the directory would set a service up as, worked out from its entry
// without writing anything: what the Apps page shows of a service before it
// is connected, and what `set-up.ts` writes.

/**
 * The setup a way in writes, before it is checked, or undefined for one the
 * directory cannot set up alone (a Mac app this computer does not run, an
 * API whose way in names no test).
 */
export function manifestFor(
  entry: AppCatalogEntry,
  way: CatalogWayIn,
  fields: ReturnType<typeof serviceManifestFields>,
  macApp?: MacAppDefinition,
): Record<string, unknown> | undefined {
  return way.kind === "mcp"
    ? {
        auth: parseAuth(way.auth, "mcp"),
        ...fields,
        type: "mcp",
        url: way.endpoint,
      }
    : way.kind === "local"
      ? {
          ...(way.args.length > 0 && { args: way.args }),
          auth: serverAuth(way),
          ...(way.macApp !== undefined && { macApp: way.macApp }),
          package: way.package,
          runtime: way.runtime,
          ...fields,
          type: "mcp-local",
        }
      : way.kind === "app-program"
        ? {
            auth: serverAuth(way),
            macApp: way.bundleId,
            package: way.program,
            runtime: "app",
            ...fields,
            type: "mcp-local",
          }
        : way.kind === "app-bundle"
          ? {
              auth: serverAuth(way),
              macApp: way.bundleId,
              package: way.url,
              runtime: "bundle",
              ...fields,
              type: "mcp-local",
            }
          : way.kind === "api" && way.test !== undefined
            ? {
                auth: parseAuth(way.auth, "api"),
                ...fields,
                test: { path: way.test },
                type: "api",
                url: way.endpoint,
              }
            : way.kind === "web"
              ? {
                  ...fields,
                  type: "web",
                  url: way.url,
                }
              : way.kind === "cli"
                ? {
                    command: way.command,
                    ...(entry.macBundleIds?.[0] && {
                      macApp: entry.macBundleIds[0],
                    }),
                    ...fields,
                    type: "cli",
                  }
                : macApp
                  ? {
                      auth: { kind: "none" },
                      // What the app is drawn as: System Settings, not the
                      // System Events it asks macOS for.
                      macApp: catalogEntryIconApp(entry) ?? macApp.bundleId,
                      package: macApp.server,
                      runtime: "bundled",
                      ...fields,
                      type: "mcp-local",
                    }
                  : undefined;
}

/** What a server that runs on this machine takes: a key in the variable its way in names, or nothing. */
function serverAuth({ envVar }: { envVar?: string }) {
  return envVar === undefined ? { kind: "none" } : { envVar, kind: "env" };
}

/**
 * The server on this computer that Connect on a service's own way in sets up
 * and, once allowed, runs: what runs in the words the go-ahead is asked with
 * (`describeLocalLaunch`), and whether it is a program inside the service's
 * app, which nothing installs. Undefined for a service reached any other way,
 * one of the Mac's own apps among them.
 */
export function catalogEntryLocalServer(
  entry: AppCatalogEntry,
): { inApp: boolean; runs: string } | undefined {
  // The setup Connect writes, but for one of the Mac's own apps, which is
  // written only with the app this computer runs. Nothing is said for a
  // setup this build cannot read or build, which Connect cannot write either.
  let candidate: ReturnType<typeof manifestFor>;
  try {
    candidate = manifestFor(
      entry,
      catalogWayIn(entry),
      serviceManifestFields(entry, { anotherAccount: false, web: false }),
    );
  } catch {
    return undefined;
  }
  const { data: manifest } = AppManifestSchema.safeParse(candidate);
  return manifest?.type === "mcp-local"
    ? {
        inApp: manifest.runtime === "app",
        runs: describeLocalLaunch(manifest, entry.name),
      }
    : undefined;
}

/**
 * What the service calls the key it can be set up on instead of the sign-in
 * the directory reaches it by (`catalogKeyWayIn`), where the directory can
 * set that up with no agent; undefined where it cannot.
 */
export function directoryKeyWay(
  entry: AppCatalogEntry,
): undefined | { keyName: string } {
  const keyWay = catalogKeyWayIn(entry);
  const candidate =
    keyWay &&
    manifestFor(
      entry,
      keyWay.way,
      serviceManifestFields(entry, { anotherAccount: false, web: false }),
    );
  const manifest = AppManifestSchema.safeParse(candidate).data;
  return keyWay !== undefined &&
    manifest !== undefined &&
    guidePlaceholdersLeft(manifest, guideSkeleton(manifest, entry)).length === 0
    ? { keyName: keyWay.keyName }
    : undefined;
}

/**
 * The ways to connect a service besides the sign-in it is first reached by,
 * its own or its site's, as its page lists them under that sign-in: the key
 * the directory lists for it, its app on this computer, its site, and then
 * a chat. Empty for a service first reached any other way, or with nothing
 * but a chat beside its sign-in.
 */
export function catalogOtherWays(
  entry: AppCatalogEntry,
): Pick<AppWay, "id" | "label" | "line">[] {
  const [first, ...rest] = catalogWays(entry);
  if (first?.id !== "sign-in" && first?.id !== "site") {
    return [];
  }
  const others = rest.filter(
    (way) =>
      (way.id === "token" && directoryKeyWay(entry) !== undefined) ||
      way.id === "app" ||
      way.id === "site",
  );
  const agent = rest.find((way) => way.id === "agent");
  return others.length === 0 || agent === undefined
    ? []
    : [...others, agent].map(({ id, label, line }) => ({ id, label, line }));
}

/** A way the directory lists for an app's service, ready to be set up. */
export interface ListedWay {
  /** What the service calls the key it takes, where it takes one. */
  keyName?: string;
  manifest: AppManifest;
}

/**
 * The way the directory lists for the app's service beside the one it is set
 * up on, complete enough to connect with nothing looked up: its API
 * (`catalogApi`), or its server's tools. It keeps the person's own address of
 * the service (`home`), which the app has or its site is at.
 */
export function listedWay(
  { manifest, slug }: Pick<AppInfo, "manifest" | "slug">,
  id: string,
): ListedWay | undefined {
  const entry = catalogEntryForApp(slug, manifest);
  if (entry === undefined || ownWayId(manifest) === id) {
    return undefined;
  }
  const api = id === "api" ? catalogApi(entry) : undefined;
  const way = id === "tools" ? catalogWayIn(entry) : undefined;
  const setup = api
    ? apiManifest(entry, api)
    : way?.kind === "mcp" || way?.kind === "local"
      ? manifestFor(entry, way, serviceFields(entry))
      : undefined;
  const address =
    manifest.type === "web"
      ? knownAddressAt(entry, manifest.url)
      : "home" in manifest
        ? manifest.home
        : undefined;
  const candidate = AppManifestSchema.safeParse(
    setup && address !== undefined ? atOwnAddress(setup, address) : setup,
  );
  return candidate.success
    ? {
        ...(api?.keyName !== undefined && { keyName: api.keyName }),
        manifest: candidate.data,
      }
    : undefined;
}

/** The setup of a service's API as the directory gives it whole; undefined where it names no place this build can put its key. */
function apiManifest(entry: AppCatalogEntry, api: CatalogApi) {
  const auth = catalogKeyPlacement(api.auth);
  if (auth === undefined) {
    return undefined;
  }
  return {
    ...serviceFields(entry),
    auth: parseAuth(auth, "api"),
    ...(api.headers && { headers: api.headers }),
    test: apiTest(api),
    type: "api",
    url: api.endpoint,
  };
}

/** The request that proves a key for a listed API, as a setup has it. */
export function apiTest({ test: { body, method, path } }: CatalogApi) {
  return {
    ...(body !== undefined && {
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    ...(method && { method }),
    path,
  };
}

/** What a setup says of the service itself, for the one app of it. */
export function serviceFields(entry: AppCatalogEntry) {
  return serviceManifestFields(entry, { anotherAccount: false, web: false });
}

/** A setup from the directory moved to the person's own address of the service: where a web app is, and what a hosted one opens. */
export function atOwnAddress(
  setup: Record<string, unknown>,
  address: string,
): Record<string, unknown> {
  return setup.type === "web"
    ? // The vendor's sign-in page signs in to nothing at the person's own address.
      { ...omit(setup, ["signIn"]), url: address }
    : setup.type === "mcp" || setup.type === "api"
      ? { ...setup, home: address }
      : setup;
}
