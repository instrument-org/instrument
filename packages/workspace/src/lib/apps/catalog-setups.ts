import { type MacAppDefinition } from "../mac-apps/tool";
import {
  type AppCatalogEntry,
  type AppWay,
  serviceManifestFields,
} from "./catalog";
import { AppManifestSchema } from "./manifest";
import { describeLocalLaunch } from "./mcp/local-server";
import { guidePlaceholdersLeft, guideSkeleton } from "./store";
import { catalogWays } from "./ways";
import {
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
                    macApp: macApp.bundleId,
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
