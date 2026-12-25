import { TOOL_NAMES } from "../../tools/name";
import { APP_COMMAND } from "../../model-text/commands/app-command";
import { getWorkspaceConfig } from "../workspace-config";
import { catalogEntryForApp } from "./catalog";
import { type ApiAppManifest, type AppManifest } from "./manifest";
import { appKeySlots, type GivenKey, type PlacedKey } from "./keys";
import { credentialOrigin } from "./origin-bound";
import { redactCredential, redactKeys } from "./request";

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

export type AppKeysLookup =
  | { kind: "moved"; savedFor: string; sendsTo: string }
  | { kind: "missing"; labels: string[] }
  | { keys: PlacedKey[]; kind: "ok" };

/**
 * The app's stored keys for the manifest as it stands, or why there are none
 * to send: one never stored, or one stored for an origin the manifest no
 * longer names. `trying` stands in for the stored ones it names, for a test
 * of keys before they are kept.
 */
export async function lookupAppKeys(
  slug: string,
  manifest: AppManifest,
  { trying = [] }: { trying?: GivenKey[] } = {},
): Promise<AppKeysLookup> {
  const stored = await getWorkspaceConfig().apps.getCredentials(slug);
  const origin = credentialOrigin(manifest);
  const keys: PlacedKey[] = [];
  const labels: string[] = [];
  let isMissing = false;
  for (const { label, placement } of appKeySlots(manifest)) {
    const named = (key: { label?: string | undefined }) => key.label === label;
    const given = trying.find(named);
    const kept = stored.find(named);
    if (given) {
      keys.push({ placement, value: given.value });
    } else if (kept === undefined) {
      isMissing = true;
      labels.push(...(label === undefined ? [] : [label]));
    } else if (kept.origin === origin) {
      keys.push({ placement, value: kept.value });
    } else {
      return { kind: "moved", savedFor: kept.origin, sendsTo: origin };
    }
  }
  return isMissing ? { kind: "missing", labels } : { keys, kind: "ok" };
}

/**
 * The service's addresses the app's keys, or its sign-in, may be sent to: its
 * own, those the directory lists beside it, and for a key, those the setup
 * names that the user approved with every key it sends. The setup is the
 * agent's to write, so an address it names alone is not one of them
 * (`unapprovedHosts`), and neither is one a page or an answer names.
 */
export async function keyOrigins(
  slug: string,
  manifest: ApiAppManifest,
): Promise<string[]> {
  const origin = credentialOrigin(manifest);
  const stored = (await getWorkspaceConfig().apps.getCredentials(slug)).filter(
    (key) => key.origin === origin,
  );
  const approved = (manifest.hosts ?? []).filter(
    (host) =>
      stored.length > 0 && stored.every(({ hosts }) => hosts?.includes(host)),
  );
  return [...new Set([origin, ...listedHosts(slug, manifest), ...approved])];
}

/** The service's other addresses the directory lists for the API an app's setup is on. */
function listedHosts(slug: string, manifest: ApiAppManifest): string[] {
  const origin = credentialOrigin(manifest);
  return (catalogEntryForApp(slug, manifest)?.interfaces ?? []).flatMap(
    ({ endpoint, hosts = [] }) =>
      endpoint !== undefined && URL.parse(endpoint)?.origin === origin
        ? hosts
        : [],
  );
}

/** The addresses a key given now would go to besides the app's own: what a card shows beside it. */
export function otherKeyHosts(slug: string, manifest: AppManifest): string[] {
  return manifest.type === "api"
    ? [...new Set([...listedHosts(slug, manifest), ...(manifest.hosts ?? [])])]
    : [];
}

/** The addresses an app's setup names that its key may not be sent to until the user gives it for them. */
export async function unapprovedHosts(
  slug: string,
  manifest: AppManifest,
): Promise<string[]> {
  if (manifest.type !== "api" || manifest.hosts === undefined) {
    return [];
  }
  const allowed = await keyOrigins(slug, manifest);
  return manifest.hosts.filter((host) => !allowed.includes(host));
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
  slug: string,
  manifest: AppManifest,
): Promise<PlacedKey[]> {
  if (appKeySlots(manifest).length === 0) {
    return [];
  }
  const found = await lookupAppKeys(slug, manifest);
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
  slug: string,
  manifest: AppManifest,
  keys: PlacedKey[],
) {
  const oauthTokens =
    manifest.type === "mcp" && manifest.auth.kind === "oauth"
      ? (await getWorkspaceConfig().apps.oauth?.store.getTokens(slug))?.value
      : undefined;
  return (text: string) => {
    let out = redactKeys(text, keys);
    out = redactCredential(out, oauthTokens?.access_token ?? null);
    return redactCredential(out, oauthTokens?.refresh_token ?? null);
  };
}
