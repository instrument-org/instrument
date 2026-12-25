import {
  alsoAt,
  apiReference,
} from "../../model-text/commands/app-ways-model-text";
import { splitWay } from "./app-ways";
import { catalogApiAt, catalogEntryForApp } from "./catalog";
import { keyOrigins } from "./credential-origin";
import { type AppManifest } from "./manifest";

/** An app, or one of its further ways, as far as what is said of it goes. */
interface Reached {
  manifest: AppManifest;
  slug: string;
}

/**
 * What the directory says of an app's further API: its endpoints and what a
 * request has to get right, put together when it is read and never stored, so
 * it is what the directory says today. Undefined for a server, whose tools
 * describe themselves, and for an API the directory does not have.
 */
export function wayReference({ manifest, slug }: Reached): string | undefined {
  if (manifest.type !== "api") {
    return undefined;
  }
  const entry = catalogEntryForApp(slug, manifest);
  const api = entry && catalogApiAt(entry, manifest.url);
  return (
    api && apiReference({ ...api, app: splitWay(slug).app, url: manifest.url })
  );
}

/** What follows an app's guide: the service's other addresses its key goes to; empty where it has none. */
export async function addressesOf({
  manifest,
  slug,
}: Reached): Promise<string> {
  if (manifest.type !== "api") {
    return "";
  }
  const [, ...others] = await keyOrigins(slug, manifest);
  return others.length === 0 ? "" : `\n${alsoAt(slug, others)}\n`;
}
