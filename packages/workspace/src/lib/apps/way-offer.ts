import {
  type AppCatalogEntry,
  catalogEntryForApp,
  serviceManifestFields,
} from "./catalog";
import { alsoAt } from "../../model-text/commands/app-ways-model-text";
import { keyOrigins } from "./credential-origin";
import { splitWay, type WayId, wayIdOf, waySlug } from "./app-ways";
import { type AppManifest, AppManifestSchema, AppSlugSchema } from "./manifest";
import { manifestFor } from "./set-up";
import { type AppInfo, guideSkeleton, loadApp, writeApp } from "./store";
import { catalogKeyPlacement, catalogWayIn } from "./way-in";

/** A way the directory lists for an app's service, ready to be set up. */
export interface ListedWay {
  /** What the service calls the key it takes, where it takes one. */
  keyName?: string;
  /** Where the user makes the key. */
  keyPage?: string;
  manifest: AppManifest;
}

/**
 * The way the directory lists for the app's service beside the one it is set
 * up on, complete enough to connect with nothing looked up: its API, with
 * the check that proves a key and the page a key is made on, or its tools.
 */
export function listedWay(
  app: Pick<AppInfo, "manifest" | "slug">,
  way: WayId,
): ListedWay | undefined {
  const entry = catalogEntryForApp(splitWay(app.slug).app, app.manifest);
  if (entry === undefined || wayIdOf(app.manifest) === way) {
    return undefined;
  }
  return way === "api"
    ? listedApi(entry)
    : way === "tools"
      ? listedTools(entry)
      : undefined;
}

function listedApi(entry: AppCatalogEntry): ListedWay | undefined {
  const test = entry.apiGuide?.test;
  const surface = entry.interfaces.find(
    ({ auth, endpoint, format, keyPage }) =>
      format !== "mcp" &&
      endpoint !== undefined &&
      keyPage !== undefined &&
      catalogKeyPlacement(auth) !== undefined,
  );
  const auth = catalogKeyPlacement(surface?.auth);
  if (surface?.endpoint === undefined || auth === undefined || !test) {
    return undefined;
  }
  return wayOf(
    manifestFor(
      entry,
      { auth, endpoint: surface.endpoint, kind: "api", test },
      fieldsOf(entry),
    ),
    {
      keyName: surface.keyName ?? "key",
      ...(surface.keyPage && { keyPage: surface.keyPage }),
    },
  );
}

function listedTools(entry: AppCatalogEntry): ListedWay | undefined {
  const way = catalogWayIn(entry);
  return way.kind === "mcp" || way.kind === "local"
    ? wayOf(manifestFor(entry, way, fieldsOf(entry)))
    : undefined;
}

function fieldsOf(entry: AppCatalogEntry) {
  return serviceManifestFields(entry, { anotherAccount: false, web: false });
}

function wayOf(
  candidate: Record<string, unknown> | undefined,
  key: Pick<ListedWay, "keyName" | "keyPage"> = {},
): ListedWay | undefined {
  const manifest = AppManifestSchema.safeParse(candidate);
  return manifest.success ? { ...key, manifest: manifest.data } : undefined;
}

/**
 * Sets one of an app's ways up from the directory, under the name it is asked
 * for by (`linear.api`): done by the ask itself, so an app has no way until
 * work needs it. Whether the directory had one to set up.
 */
export async function setUpListedWay(slug: string): Promise<boolean> {
  const { app: base, way } = splitWay(slug);
  const app = await loadApp(base);
  if (way === undefined || app.isErr()) {
    return false;
  }
  const listed = listedWay(app.value, way);
  if (listed === undefined) {
    return false;
  }
  const own = waySlug(base, way);
  await writeApp({
    guide: guideSkeleton(
      listed.manifest,
      catalogEntryForApp(AppSlugSchema.parse(base), app.value.manifest),
      own,
    ),
    manifest: listed.manifest,
    name: app.value.name,
    slug: own,
  });
  return true;
}

/** What follows an app's guide: the service's other addresses its key goes to; empty where it has none. */
export async function addressesOf({
  manifest,
  slug,
}: Pick<AppInfo, "manifest" | "slug">): Promise<string> {
  if (manifest.type !== "api") {
    return "";
  }
  const [, ...others] = await keyOrigins(slug, manifest);
  return others.length === 0 ? "" : `\n${alsoAt(slug, others)}\n`;
}
