import { type WorkspaceAppsConfig } from "../../types";
import {
  alsoAt,
  apiReference,
} from "../../model-text/commands/app-ways-model-text";
import { requestedAs, splitWay } from "./app-ways";
import { catalogApiAt, catalogEntryForApp } from "./catalog";
import { keyOrigins } from "./credential-origin";
import { type AppManifest } from "./manifest";
import { guidePlaceholdersLeft } from "./store";

/** An app, or one of its further ways, as far as what is said of it goes. */
interface Reached {
  manifest: AppManifest;
  slug: string;
}

/**
 * What a request by an app's further API takes, beside the app's guide: where
 * it is, and what the directory says of its endpoints and conventions, put
 * together when it is read and never stored, so it is what the directory says
 * today. Undefined for the app's own setup, whose guide says it, and for a
 * server, whose tools describe themselves.
 */
export function wayReference({ manifest, slug }: Reached): string | undefined {
  if (manifest.type !== "api" || splitWay(slug).way === undefined) {
    return undefined;
  }
  const { conventions, endpoints } = listedApi({ manifest, slug }) ?? {};
  return apiReference({
    app: requestedAs(slug),
    conventions,
    endpoints,
    url: manifest.url,
  });
}

function listedApi({ manifest, slug }: Reached) {
  const entry = catalogEntryForApp(slug, manifest);
  return manifest.type === "api" && entry
    ? catalogApiAt(entry, manifest.url)
    : undefined;
}

/**
 * What is left of an app's guide to write before it connects: all of it, or
 * the prompts still in it, for the app's own API. A further API has what the
 * directory says of it, or else needs only that the app has a guide.
 */
export function guideToWrite(
  { manifest, slug }: Reached,
  guide: null | string,
): { missing: boolean; prompts: string[] } {
  if (manifest.type !== "api") {
    return { missing: false, prompts: [] };
  }
  if (splitWay(slug).way !== undefined) {
    return {
      missing: guide === null && listedApi({ manifest, slug }) === undefined,
      prompts: [],
    };
  }
  return {
    missing: guide === null,
    prompts: guide === null ? [] : guidePlaceholdersLeft(manifest, guide),
  };
}

/** What follows an app's guide: the service's other addresses its key goes to; empty where it has none. */
export async function addressesOf(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  { manifest, slug }: Reached,
): Promise<string> {
  if (manifest.type !== "api") {
    return "";
  }
  const [, ...others] = await keyOrigins(apps, slug, manifest);
  return others.length === 0 ? "" : `\n${alsoAt(requestedAs(slug), others)}\n`;
}
