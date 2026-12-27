import {
  type OAuthClientInformationFull,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { omit } from "radashi";
import { z } from "zod";

import { type WorkspaceConfig } from "../../types";
import { keyStore } from "../model-access/key-store";
import { type McpOAuthStore } from "./mcp/oauth-provider";
import { type OriginBound } from "./origin-bound";

/**
 * What is kept of one app's sign-in with OAuth: the client registration and
 * the tokens, each with the origin of the server it was obtained for, and
 * what the callback of a sign-in under way is checked and redeemed with.
 */
interface StoredSignIn {
  clientInformation?: OriginBound<OAuthClientInformationFull>;
  codeVerifier?: string;
  state?: string;
  tokens?: OriginBound<OAuthTokens>;
}

// Read by its shape alone: the values in it are the SDK's, and are kept as
// they were written.
const StoredSignInSchema = z.looseObject({});
const StoreSchema = z.object({
  flows: z.record(z.string(), StoredSignInSchema).default({}),
});

/**
 * The apps' sign-ins with OAuth, by slug, in the key file main seals. Tokens
 * and client secrets are kept only here, never in an app's folder or the
 * model's context.
 */
const STORE = keyStore<z.output<typeof StoreSchema>>({
  entries: { flows: StoredSignInSchema },
  fallback: () => ({ flows: {} }),
  file: "app-oauth",
  log: {
    error: (...args: unknown[]) => {
      console.error("[app-sign-ins]", ...args);
    },
  },
  parse: (json) => StoreSchema.parse(json),
});

/** Reads the apps' sign-ins from their key file, through main; called once as the host starts. */
export async function loadAppSignIns(
  keyFiles: WorkspaceConfig["keyFiles"],
): Promise<void> {
  await STORE.load(keyFiles);
}

/** An app's sign-in as it is in memory. */
function signInOf(slug: string): StoredSignIn {
  // This store and the ones before it wrote the values it reads.
  return (STORE.get("flows")[slug] ?? {}) as StoredSignIn;
}

/** An app's sign-in; fails where the file can't be read. */
async function readSignIn(slug: string): Promise<StoredSignIn> {
  await STORE.read("flows");
  return signInOf(slug);
}

/** A stored value only when it carries the origin it was obtained for. */
function withOrigin<T>(
  stored: OriginBound<T> | undefined,
): OriginBound<T> | undefined {
  return typeof stored?.origin === "string" && stored.value !== undefined
    ? stored
    : undefined;
}

/** Whether the tokens kept for an app now are `tokens`. */
function hasTokens(slug: string, tokens: OAuthTokens): boolean {
  const stored = signInOf(slug).tokens?.value;
  return (
    stored?.access_token === tokens.access_token &&
    stored.refresh_token === tokens.refresh_token
  );
}

function change(slug: string, patch: StoredSignIn): Promise<void> {
  const flows = STORE.get("flows");
  return STORE.set("flows", { ...flows, [slug]: { ...flows[slug], ...patch } });
}

/** Keeps `patch` in an app's sign-in, refused before it is made where it couldn't be saved. */
async function save(slug: string, patch: StoredSignIn): Promise<void> {
  await STORE.requireSavable();
  await change(slug, patch);
}

/** Takes `fields` out of an app's sign-in, where `isStill` once the file is read. */
async function clear(
  slug: string,
  fields: (keyof StoredSignIn)[],
  isStill: () => boolean = () => true,
): Promise<void> {
  await STORE.read("flows");
  if (!isStill()) {
    return;
  }
  const flows = STORE.get("flows");
  const signIn = flows[slug];
  if (signIn === undefined || !fields.some((field) => field in signIn)) {
    return;
  }
  await STORE.set("flows", { ...flows, [slug]: omit(signIn, fields) });
}

/** The apps' sign-ins, as the sign-in flow and each request read and write them. */
export const storedSignIns: McpOAuthStore = {
  clearClientInformation: (slug) => clear(slug, ["clientInformation"]),
  clearTokens: (slug, refused) =>
    clear(
      slug,
      ["tokens"],
      () => refused === undefined || hasTokens(slug, refused),
    ),
  clearTransient: (slug) => clear(slug, ["codeVerifier", "state"]),
  getClientInformation: async (slug) =>
    withOrigin((await readSignIn(slug)).clientInformation),
  getCodeVerifier: async (slug) => (await readSignIn(slug)).codeVerifier,
  getState: async (slug) => (await readSignIn(slug)).state,
  getTokens: async (slug) => withOrigin((await readSignIn(slug)).tokens),
  saveClientInformation: (slug, clientInformation) =>
    save(slug, { clientInformation }),
  saveCodeVerifier: (slug, codeVerifier) => save(slug, { codeVerifier }),
  saveRefreshedTokens: async (slug, tokens, spent) => {
    await STORE.read("flows");
    if (!hasTokens(slug, spent)) {
      return false;
    }
    // The service no longer takes the ones these replace, so these are used
    // from memory where they couldn't be saved, which the store logs.
    await change(slug, { tokens }).catch(() => undefined);
    return true;
  },
  saveState: (slug, state) => save(slug, { state }),
  saveTokens: (slug, tokens) => save(slug, { tokens }),
};

/** The slug of every app with a sign-in kept here; fails where the file can't be read. */
export function appsWithSignIn(): Promise<string[]> {
  return STORE.names("flows");
}

/** Takes away all that is kept of an app's sign-in, and fails where that wasn't saved, with it still there. */
export async function forgetAppSignIn(slug: string): Promise<void> {
  await STORE.remove("flows", (name) => name === slug);
}
