import { ownWayId } from "./app-ways";
import { catalogApi, catalogEntryForApp } from "./catalog";
import { listedWay } from "./catalog-setups";
import { type AppInfo } from "./store";
import { catalogSignInKind, catalogWayIn } from "./way-in";

/** A connection an app's page can add beside the one it has (`addWay`). */
export interface AppOffer {
  /** What a key's API does that the service's own server does not. */
  adds?: string;
  /** The id of the way it adds, `api` or `tools`. */
  id: string;
  /** What the person gives it: a key, or a sign-in to the service. */
  kind: "key" | "sign-in";
  /** What the service calls its key. */
  keyName?: string;
}

/**
 * What an app's page offers to add: the service's direct sign-in, for an app
 * worked on its site, and the key the directory lists beside its server for
 * what the server leaves out. Nothing for an app put on its site because the
 * service refused its sign-in.
 */
export function appOffers({
  manifest,
  slug,
}: Pick<AppInfo, "manifest" | "slug">): AppOffer[] {
  if (
    manifest.type === "cli" ||
    (manifest.type === "web" && manifest.webChosen)
  ) {
    return [];
  }
  const entry = catalogEntryForApp(slug, manifest);
  if (entry === undefined) {
    return [];
  }
  const api = catalogApi(entry);
  const offers: AppOffer[] = [];
  const wayIn = catalogWayIn(entry);
  if (
    ownWayId(manifest) === undefined &&
    catalogSignInKind(wayIn) === "sign-in"
  ) {
    offers.push({
      id: wayIn.kind === "api" ? "api" : "tools",
      kind: "sign-in",
    });
  }
  if (api?.adds !== undefined) {
    offers.push({
      adds: api.adds,
      id: "api",
      ...(api.keyName !== undefined && { keyName: api.keyName }),
      kind: "key",
    });
  }
  // Its own setup is none of them.
  return offers.filter(
    ({ id }) => listedWay({ manifest, slug }, id) !== undefined,
  );
}
