import { type WorkspaceAppsConfig } from "../../types";
import { TOOL_NAMES } from "../../tools/name";
import { APP_COMMAND } from "../../model-text/commands/app-command";
import { isLoopbackHost } from "./app-address";
import { catalogApiHosts, catalogEntryForApp } from "./catalog";
import { type ApiAppManifest, type AppManifest } from "./manifest";
import { appKeySlots, type GivenKey, type PlacedKey } from "./keys";
import { boundTo, credentialOrigin, type StoredAppKey } from "./origin-bound";
import { redactCredential, redactKeys } from "./request";
import { onSameSite } from "./same-site";
import { noteSignInReplaced } from "./sign-in-watch";

/**
 * The words that send the agent back to the user when a secret is stored for
 * one origin and the manifest now points at another.
 */
export function credentialMovedMessage({
  noun,
  savedFor,
  sendsTo,
}: {
  noun: "key" | "sign-in";
  savedFor: string;
  sendsTo: string;
}): string {
  return `The stored ${noun} was approved for ${savedFor}, and this manifest would send it to ${sendsTo}. A ${noun} only goes where the user gave it: ask for it again with ${TOOL_NAMES.connectApp}.`;
}

/** What a person is told where an app's setup no longer goes to the address their card or page `showed`. */
export function pointsElsewhereMessage(
  manifest: AppManifest,
  showed: string,
): string {
  return `The app now points at ${credentialOrigin(manifest)} instead of ${showed}. Check the new address before going on.`;
}

/** Keys to test before they are kept, with the address the person gave them for: they go to no other. */
export interface TriedKeys {
  keys: GivenKey[];
  origin: string;
}

export type AppKeysLookup =
  | { kind: "moved"; savedFor: string; sendsTo: string }
  | { kind: "missing"; labels: string[] }
  | { keys: PlacedKey[]; kind: "ok" };

/**
 * The app's stored keys for the manifest as it stands, or why there are none
 * to send: one never stored, or one stored for an origin the manifest no
 * longer names. `trying` stands in for the stored ones it names, for a test
 * of keys before they are kept, and is held to its origin as they are.
 */
export async function lookupAppKeys(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppManifest,
  { trying }: { trying?: TriedKeys | undefined } = {},
): Promise<AppKeysLookup> {
  const stored = await apps.getCredentials(slug);
  const origin = credentialOrigin(manifest);
  const keys: PlacedKey[] = [];
  const labels: string[] = [];
  let isMissing = false;
  for (const { label, placement } of appKeySlots(manifest)) {
    const named = (key: { label?: string | undefined }) => key.label === label;
    const given = trying?.keys.find(named);
    const key =
      trying && given
        ? { origin: trying.origin, value: given.value }
        : stored.find(named);
    if (key === undefined) {
      isMissing = true;
      labels.push(...(label === undefined ? [] : [label]));
    } else if (key.origin === origin) {
      keys.push({ placement, value: key.value });
    } else {
      return { kind: "moved", savedFor: key.origin, sendsTo: origin };
    }
  }
  return isMissing ? { kind: "missing", labels } : { keys, kind: "ok" };
}

/**
 * Where a key may be sent by this address: its https origin, or undefined for
 * one no key goes to whoever names it, such as plain http, this computer, or
 * an address with a username in it, which reads as another host's. A host
 * spelled with a closing dot is refused, since the card would show it as the
 * host without one.
 */
export function keyAddress(address: string): string | undefined {
  const url = URL.parse(address);
  return url?.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    !url.hostname.endsWith(".") &&
    !url.hostname.endsWith(".localhost") &&
    !isLoopbackHost(url.hostname)
    ? url.origin
    : undefined;
}

const isKeyAddress = (host: string) => keyAddress(host) === host;

/** The stored keys an app's requests send, with where each may go; none while one of them is missing or was saved for another origin. */
export async function sentAppKeys(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppManifest,
): Promise<StoredAppKey[]> {
  return sentOf(await apps.getCredentials(slug), manifest);
}

/** The keys among an app's `stored` ones its requests send (`sentAppKeys`). */
function sentOf(stored: StoredAppKey[], manifest: AppManifest) {
  const origin = credentialOrigin(manifest);
  const slots = appKeySlots(manifest);
  const sent = slots.flatMap(
    ({ label }) =>
      stored.find((key) => key.label === label && key.origin === origin) ?? [],
  );
  return sent.length === slots.length ? sent : [];
}

/**
 * An app's key as a window may show it: the day it was saved, and its last
 * four characters where it is long enough that four give little of it away.
 */
export interface ShownAppKey {
  endsIn?: string;
  isSaved: boolean;
  label?: string;
  savedAt?: number;
}

const SHOWN_OF_KEY = 4;
const SHORTEST_KEY_SHOWN = 16;

/**
 * The keys an app's setup asks for, in its order, as they may be shown; one
 * saved for another address counts as none. `hasKey` is whether any is kept,
 * for whatever address.
 */
export async function shownAppKeys(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppManifest,
): Promise<{ hasKey: boolean; keys: ShownAppKey[] }> {
  const stored = await apps.getCredentials(slug);
  const origin = credentialOrigin(manifest);
  return {
    hasKey: stored.length > 0,
    keys: appKeySlots(manifest).map(({ label }) => {
      const named = label === undefined ? {} : { label };
      const key = stored.find((entry) => entry.label === label);
      const value = boundTo(key, origin);
      if (key === undefined || value === undefined) {
        return { ...named, isSaved: false };
      }
      return {
        ...named,
        ...(value.length < SHORTEST_KEY_SHOWN
          ? {}
          : { endsIn: value.slice(-SHOWN_OF_KEY) }),
        isSaved: true,
        ...(key.savedAt === undefined ? {} : { savedAt: key.savedAt }),
      };
    }),
  };
}

/** Keeps the keys a person gave an app, for `origin` and the further `hosts` they were shown. */
export async function saveGivenKeys(
  apps: Pick<WorkspaceAppsConfig, "saveCredentials">,
  slug: string,
  {
    hosts,
    keys,
    origin,
  }: { hosts: string[]; keys: GivenKey[]; origin: string },
): Promise<void> {
  const savedAt = Date.now();
  await apps.saveCredentials(slug, () =>
    keys.map((key) => ({
      ...key,
      ...(hosts.length > 0 && { hosts }),
      origin,
      savedAt,
    })),
  );
  noteSignInReplaced(slug);
}

/**
 * Lets the keys an app sends go to `hosts` too, each kept beside every one
 * of them for `origin`, the address its card or page showed. Answers false,
 * changing nothing, where the app sends none there.
 */
export async function allowKeyHosts(
  apps: Pick<WorkspaceAppsConfig, "getCredentials" | "saveCredentials">,
  slug: string,
  manifest: AppManifest,
  { hosts, origin }: { hosts: string[]; origin: string },
): Promise<boolean> {
  if (manifest.type !== "api" || credentialOrigin(manifest) !== origin) {
    return false;
  }
  if ((await sentAppKeys(apps, slug, manifest)).length === 0) {
    return false;
  }
  await apps.saveCredentials(slug, (stored) =>
    sentOf(stored, manifest).map((key) => ({
      ...key,
      hosts: [...new Set([...(key.hosts ?? []), ...hosts])],
    })),
  );
  return true;
}

/**
 * The service's addresses the app's keys, or its sign-in, may be sent to: its
 * own, those the directory lists for its API on the same site, and those the
 * user allowed every key it sends to go to. The directory changes with no
 * release, so one it lists on another site is the user's to allow, as is one
 * the agent, a page or an answer names, on the service's site or not.
 */
export async function keyOrigins(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: ApiAppManifest,
): Promise<string[]> {
  return [
    ...new Set([
      credentialOrigin(manifest),
      ...listedHosts(slug, manifest).filter((host) =>
        onSameSite(new URL(host).hostname, manifest.url),
      ),
      ...(await allowedHosts(apps, slug, manifest)),
    ]),
  ];
}

/** The addresses the user allowed for every key the app sends, each kept beside the key it was allowed for. */
async function allowedHosts(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppManifest,
): Promise<string[]> {
  const [first, ...rest] = await sentAppKeys(apps, slug, manifest);
  return (first?.hosts ?? []).filter(
    (host) =>
      isKeyAddress(host) && rest.every(({ hosts }) => hosts?.includes(host)),
  );
}

/** The service's other addresses the directory lists for the API an app's setup is on. */
function listedHosts(slug: string, manifest: ApiAppManifest): string[] {
  const entry = catalogEntryForApp(slug, manifest);
  return entry ? catalogApiHosts(entry, manifest.url).filter(isKeyAddress) : [];
}

/**
 * The addresses a key given now would go to besides the app's own, which a
 * card or page shows beside its field and saving the key records on it: every
 * one the directory lists, and those the key it replaces was allowed for.
 */
export async function otherKeyHosts(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppManifest,
): Promise<string[]> {
  return manifest.type === "api" && appKeySlots(manifest).length > 0
    ? [
        ...new Set([
          ...listedHosts(slug, manifest),
          ...(await allowedHosts(apps, slug, manifest)),
        ]),
      ]
    : [];
}

/** That an app has no key stored, or which of its keys it has none of, to follow its name. */
export function hasNoKeyStored(labels: string[]): string {
  return labels.length === 0
    ? "has no key stored"
    : `has no ${labels.map((label) => `"${label}"`).join(" or ")} key stored`;
}

/**
 * The keys a request or a tool call sends, for an app whose auth takes any;
 * none when it takes none, as a web app never does. Throws the words that send the agent back to
 * connect_app when a key is missing or approved for another origin.
 */
export async function requireAppKeys(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppManifest,
): Promise<PlacedKey[]> {
  if (appKeySlots(manifest).length === 0) {
    return [];
  }
  const found = await lookupAppKeys(apps, slug, manifest);
  switch (found.kind) {
    case "missing": {
      throw new Error(
        `"${slug}" ${hasNoKeyStored(found.labels)}. Ask the user for one with ${TOOL_NAMES.connectApp}, then \`${APP_COMMAND.name} test ${slug}\` after the note.`,
      );
    }
    case "moved": {
      throw new Error(credentialMovedMessage({ noun: "key", ...found }));
    }
    case "ok": {
      return found.keys;
    }
  }
}

/** Whatever authenticates the app, taken out of anything the agent will read. */
export async function redactorFor(
  apps: Pick<WorkspaceAppsConfig, "oauth">,
  slug: string,
  manifest: AppManifest,
  keys: PlacedKey[],
) {
  const oauthTokens =
    manifest.type === "mcp" && manifest.auth.kind === "oauth"
      ? (await apps.oauth?.store.getTokens(slug))?.value
      : undefined;
  return (text: string) => {
    let out = redactKeys(text, keys);
    out = redactCredential(out, oauthTokens?.access_token ?? null);
    return redactCredential(out, oauthTokens?.refresh_token ?? null);
  };
}
