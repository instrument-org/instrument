import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/electron";
import {
  AIProviderConfigIdSchema,
  GROK_ACCOUNT_PROVIDER_CONFIG,
  type PlanSignInOpensIn,
  type SignInOutcome,
  type WrongAccount,
} from "@instrument-org/shared";
import { ulid } from "ulid";
import { type Actor, createActor, fromPromise, waitFor } from "xstate";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { type AccountPerson } from "../../types";
import { grantMachine, type RefreshOutcome } from "./chatgpt-grant";
import {
  BUILT_IN_GROK_SIGN_IN_SETUP,
  fetchGrokSignInSetup,
  type GrokSignInSetup,
  GrokSignInSetupSchema,
} from "./grok-sign-in-setup";
import { keyStore } from "./key-store";
import { type ModelAccess } from "./model-access";

/**
 * Sign in with a Grok subscription (SuperGrok, or X Premium through a linked
 * X account): xAI's device-code flow against the public client our API names
 * (`grok-sign-in-setup.ts`), then each account's access token as the bearer
 * on xAI's API. A person can hold several accounts, and each is its own
 * provider config, so a chat runs on the account its model names.
 *
 * Tokens never leave the host: the gateway reads the current ones through
 * the synthesized provider configs, and main only seals the file they are
 * kept in (`keyStore`).
 */

const log = {
  error: (...args: unknown[]) => {
    console.error("[grok-account]", ...args);
  },
  info: (...args: unknown[]) => {
    console.info("[grok-account]", ...args);
  },
  warn: (...args: unknown[]) => {
    console.warn("[grok-account]", ...args);
  },
};

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const MAX_REFRESH_BACKOFF_MS = 5 * 60 * 1000;
const EXPIRED_REFRESH_WAIT_MS = 10 * 1000;
/** A refresh still unanswered after this is a failed one, tried again later. */
const REFRESH_TIMEOUT_MS = 15 * 1000;
const REVOKE_TIMEOUT_MS = 5 * 1000;
const SUBSCRIPTION_CHECK_EVERY_MS = 30 * 1000;

const TokenResponseSchema = z.object({
  access_token: z.string(),
  expires_in: z.number().optional(),
  id_token: z.string().optional(),
  refresh_token: z.string().optional(),
});

const DeviceCodeSchema = z.object({
  device_code: z.string(),
  expires_in: z.number().optional(),
  interval: z.number().optional(),
  user_code: z.string(),
  verification_uri: z.string(),
  verification_uri_complete: z.string().optional(),
});

const RegistrationSchema = z.object({
  accessToken: z.string().optional(),
  /** Unix milliseconds of the first sign-in, which orders the accounts. */
  addedAt: z.number(),
  /**
   * The client and issuer the account signed in through, which its refresh
   * token is bound to: a setup served later with another client applies to
   * new sign-ins only.
   */
  clientId: z.string().optional(),
  email: z.string().optional(),
  issuer: z.string().optional(),
  expiresAt: z.number().optional(),
  /** Ours, and the provider config id its models' URIs carry. */
  id: AIProviderConfigIdSchema,
  name: z.string().optional(),
  refreshToken: z.string().optional(),
  /** Who the account is to xAI, which two sign-ins to one account share. */
  subject: z.string(),
  /**
   * The subscription xAI last named for the account: a tier such as
   * "SuperGrok", null for none, absent until xAI has been asked.
   */
  tier: z.string().nullable().optional(),
  /** How xAI names that plan to people, such as "X Premium+". */
  tierName: z.string().optional(),
});
type Registration = z.output<typeof RegistrationSchema>;

const StoreSchema = z.object({
  // What the person calls each account, by its `id`, for those they named:
  // apart from the registrations, which every sign-in and refresh writes whole
  // and a build from before the names writes without what it doesn't know.
  accountNames: z.record(z.string(), z.string()).default({}),
  // Keyed by `id`. One whose session ended elsewhere stays, without tokens,
  // so the card can say so; signing out removes it. One this build can't read
  // is kept in the file as it is.
  registrations: z.record(z.string(), RegistrationSchema).default({}),
  // The last setup our API served, kept so refreshes follow it after a
  // restart. One that no longer validates is dropped rather than failing the
  // whole store.
  signInSetup: GrokSignInSetupSchema.optional().catch(undefined),
});
type StoreShape = z.output<typeof StoreSchema>;

const STORE = keyStore<StoreShape>({
  entries: { accountNames: z.string(), registrations: RegistrationSchema },
  fallback: () => ({ accountNames: {}, registrations: {} }),
  file: "grok-account",
  log,
  parse: (json) => StoreSchema.parse(json),
});
STORE.onDidAnyChange(() => {
  scheduleGrokRefresh();
  publisher.publish("grokAccount.changed", null);
  publisher.publish("connections.changed", null);
  publisher.publish("models.changed", null);
  publisher.publish("defaultModel.changed", null);
});

export type GrokAccountState = "no-subscription" | "signed-in" | "signed-out";

export interface GrokAccountStatus {
  /** The account's own address, or the name xAI has for one with none, whatever the person calls it. */
  address?: string;
  email?: string;
  id: string;
  /** What the account is called wherever accounts sit side by side: its `name`, else its address. */
  label: string;
  /** What the person calls it, where they named it. */
  name?: string;
  state: GrokAccountState;
  /** The plan as a person reads it, such as "X Premium+", when xAI named one. */
  plan?: string;
}

export interface GrokAccountsStatus {
  /** In the order they were first signed in to. */
  accounts: GrokAccountStatus[];
  /** The code to enter on xAI's page while a sign-in waits on it. */
  pending?: { userCode: string; verificationUri: string };
}

export type GrokSignInResult =
  | {
      account?: GrokAccountStatus;
      outcome: Extract<SignInOutcome, "canceled" | "declined" | "signed-in">;
    }
  | {
      account?: undefined;
      outcome: "wrong-account";
      wrongAccount: WrongAccount;
    };

/**
 * The sign-in under way, from the press on: its code once xAI has handed one
 * out, so a cancel before then still reaches it.
 */
let pending:
  | undefined
  | {
      code?: { userCode: string; verificationUri: string };
      controller: AbortController;
    };

/**
 * A provider config for each account that may use Grok. An account xAI names
 * no subscription for lists nothing to pick, rather than models that fail.
 */
export function grokAccountProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const all = registrations();
  return all.flatMap((registration) => {
    if (!registration.accessToken || !hasSubscription(registration)) {
      return [];
    }
    if (isDue(registration)) {
      grantOf(registration.id).send({ type: "refreshDue" });
    }
    return [
      {
        ...GROK_ACCOUNT_PROVIDER_CONFIG,
        apiKey: registration.accessToken,
        baseURL: currentSetup().apiBaseURL,
        cacheIdentifier: `grok-account-${registration.id}`,
        displayName:
          all.length === 1
            ? GROK_ACCOUNT_PROVIDER_CONFIG.displayName
            : labelFor(registration, all),
        id: registration.id,
      },
    ];
  });
}

/** Whether the Grok accounts kept here could be read: until they are, one signed in may be missing from what lists them. */
export function grokAccountsRead(): boolean {
  return getStore().isRead();
}

/** Whose each Grok account kept here is, as xAI names them, signed in or not. */
export function grokAccountSubjects() {
  return registrations().map(({ id, subject }) => ({ id, subject }));
}

/** Everyone a Grok account kept here names, signed in or not. */
export function grokAccountPeople(): AccountPerson[] {
  return registrations().flatMap((registration) =>
    registration.email
      ? [
          {
            email: registration.email,
            name: registration.name,
            providerConfigId: registration.id,
            signedIn: registration.refreshToken !== undefined,
            type: GROK_ACCOUNT_PROVIDER_CONFIG.type,
          },
        ]
      : [],
  );
}

/**
 * The accounts signed out without the person asking: signing out forgets an
 * account, so one kept without its tokens is one whose session ended.
 */
export function signedOutGrokAccounts() {
  const all = registrations();
  return all
    .filter((registration) => !registration.refreshToken)
    .map((registration) => ({
      id: registration.id,
      ...(all.length > 1 && { label: labelFor(registration, all) }),
      type: GROK_ACCOUNT_PROVIDER_CONFIG.type,
    }));
}

export function grokAccountsStatus(): GrokAccountsStatus {
  const all = registrations();
  return {
    accounts: all.map((registration) => accountStatus(registration, all)),
    ...(pending?.code && { pending: pending.code }),
  };
}

function accountStatus(
  registration: Registration,
  all: Registration[],
): GrokAccountStatus {
  const address = registration.email ?? registration.name;
  const name = nameOf(registration.id);
  return {
    ...(address && { address }),
    email: registration.email,
    id: registration.id,
    label: labelFor(registration, all),
    ...(name && { name }),
    state: !registration.refreshToken
      ? "signed-out"
      : hasSubscription(registration)
        ? "signed-in"
        : "no-subscription",
    ...(registration.tier && {
      plan: registration.tierName ?? spellTier(registration.tier),
    }),
  };
}

/**
 * Whether xAI named a subscription, or has not been asked yet: an account is
 * held back only on xAI's word that it has none.
 */
function hasSubscription(registration: Registration): boolean {
  return (
    registration.tier === undefined ||
    (registration.tier !== null &&
      registration.tier.trim().toLowerCase() !== "free")
  );
}

/** The person's name for the account, or its email, numbered from the second one on the same email. */
function labelFor(
  registration: Pick<Registration, "email" | "id" | "name">,
  all: Pick<Registration, "email" | "id">[],
): string {
  const name = nameOf(registration.id);
  if (name) {
    return name;
  }
  const label = registration.email ?? registration.name ?? "Grok account";
  const sameEmail = all.filter(
    (candidate) => candidate.email === registration.email,
  );
  const position = sameEmail.findIndex(
    (candidate) => candidate.id === registration.id,
  );
  return position > 0 ? `${label} (${String(position + 1)})` : label;
}

/** What the person calls an account, where they named it. */
function nameOf(id: string): string | undefined {
  return getStore().get("accountNames")[id];
}

/** Names an account, or takes its name away where `name` is empty. */
export async function setGrokAccountName({
  accountId,
  name,
}: {
  accountId: string;
  name: string;
}): Promise<void> {
  const store = getStore();
  await store.requireSavable();
  if (!registrationById(accountId)) {
    throw new Error("No Grok account has this id");
  }
  const { [accountId]: _previous, ...rest } = store.get("accountNames");
  await store.set("accountNames", name ? { ...rest, [accountId]: name } : rest);
}

/** Forgets the name of an account signed out of; one that couldn't be saved names nothing. */
async function forgetName(accountId: string): Promise<void> {
  await getStore()
    .remove("accountNames", (id) => id === accountId)
    .catch(noop);
}

function registrations(): Registration[] {
  return Object.values(getStore().get("registrations")).toSorted(
    (a, b) => a.addedAt - b.addedAt,
  );
}

function registrationById(id: string): Registration | undefined {
  return getStore().get("registrations")[id];
}

function getStore() {
  return STORE;
}

/**
 * Reads the accounts from their key file, through main, and keeps every
 * account's token fresh from then on; called once as the host starts.
 */
export async function loadGrokAccounts({
  keyFiles,
}: Pick<ModelAccess, "keyFiles">): Promise<void> {
  await STORE.load(keyFiles);
}

/** The setup to follow now: the last one our API served, or the built-in one. */
function currentSetup(): GrokSignInSetup {
  return getStore().get("signInSetup") ?? BUILT_IN_GROK_SIGN_IN_SETUP;
}

/**
 * Asks our API for the current setup before a sign-in, keeping what it serves
 * for later refreshes. When it cannot answer, the last one it served stands.
 */
async function loadSignInSetup(
  models: Pick<ModelAccess, "planSignIns">,
  signal: AbortSignal,
): Promise<GrokSignInSetup> {
  const fetched = await fetchGrokSignInSetup(models, signal);
  if (fetched) {
    // Asked for again before the next sign-in, so one not saved costs nothing.
    void getStore().set("signInSetup", fetched).catch(noop);
  }
  return fetched ?? currentSetup();
}

/**
 * The one writer of the registrations. Writes `next` (or, with null, forgets
 * the registration) only when the stored one is still `spent`, the one the
 * caller read before it went out: undefined for an account not stored yet.
 * Otherwise a sign-in or sign-out replaced the grant while the request was
 * out, and its answer is dropped. Answers whether it wrote, and fails where
 * the write wasn't kept on disk (`KeyStore.set`).
 */
async function saveUnlessReplaced(
  spent: Registration | undefined,
  next: null | Registration,
): Promise<boolean> {
  const id = spent?.id ?? next?.id;
  if (id === undefined) {
    return false;
  }
  const stored = registrationById(id);
  const unchanged =
    spent === undefined
      ? stored === undefined
      : stored !== undefined &&
        stored.refreshToken === spent.refreshToken &&
        stored.accessToken === spent.accessToken;
  if (!unchanged) {
    log.info("Grok grant changed while a request was out; dropping its answer");
    return false;
  }
  const store = getStore();
  const { [id]: _replaced, ...rest } = store.get("registrations");
  await store.set("registrations", next ? { ...rest, [id]: next } : rest);
  return true;
}

class TokenError extends Error {
  readonly code: string | undefined;
  constructor(
    readonly status: number,
    body: unknown,
  ) {
    const parsed = z
      .object({
        error: z.string().optional(),
        error_description: z.string().optional(),
      })
      .safeParse(body);
    const code = parsed.success ? parsed.data.error : undefined;
    super(
      parsed.success && parsed.data.error_description
        ? parsed.data.error_description
        : `Grok token request failed (${String(status)}${code ? `, ${code}` : ""})`,
    );
    this.code = code;
  }
}

async function postForm(
  url: string,
  form: Record<string, string>,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(url, {
    body: new URLSearchParams(form),
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    method: "POST",
    signal,
  });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new TokenError(response.status, body);
  }
  return body;
}

// Each claim read on its own, so one of an unexpected type (an email of null
// on an account reached through X) leaves the rest standing.
const claim = z.string().optional().catch(undefined);
const ClaimsSchema = z.object({
  email: claim,
  name: claim,
  principal_id: claim,
  sub: claim,
});

/**
 * A JWT's claims, read without checking its signature: the token came
 * straight from xAI's token endpoint over TLS, and the claims only name the
 * account.
 */
function readClaims(jwt: string): z.output<typeof ClaimsSchema> {
  const payload = jwt.split(".")[1];
  if (!payload) {
    return {};
  }
  try {
    return ClaimsSchema.parse(
      JSON.parse(Buffer.from(payload, "base64url").toString()),
    );
  } catch {
    return {};
  }
}

function registrationFromTokens(
  tokens: z.output<typeof TokenResponseSchema>,
  identity: Pick<Registration, "addedAt" | "id" | "subject"> &
    Pick<Partial<Registration>, "clientId" | "issuer">,
  previous?: Registration,
): Registration {
  const claims = tokens.id_token ? readClaims(tokens.id_token) : {};
  const clientId = identity.clientId ?? previous?.clientId;
  const issuer = identity.issuer ?? previous?.issuer;
  return {
    accessToken: tokens.access_token,
    addedAt: identity.addedAt,
    ...(clientId && { clientId }),
    ...(issuer && { issuer }),
    email: claims.email ?? previous?.email,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    id: identity.id,
    name: claims.name ?? previous?.name,
    refreshToken: tokens.refresh_token ?? previous?.refreshToken,
    subject: identity.subject,
    ...(previous?.tier !== undefined && { tier: previous.tier }),
    ...(previous?.tierName !== undefined && { tierName: previous.tierName }),
  };
}

/** What the subject of an account xAI's tokens don't name starts with. */
const UNNAMED_SUBJECT = "unnamed-";

/** Who the tokens belong to, as xAI names the account, when it does. */
function subjectOf(
  tokens: z.output<typeof TokenResponseSchema>,
): string | undefined {
  const idClaims = tokens.id_token ? readClaims(tokens.id_token) : {};
  const accessClaims = readClaims(tokens.access_token);
  return idClaims.sub ?? accessClaims.principal_id ?? accessClaims.sub;
}

const UserSchema = z.object({
  subscriptionTier: z.string().nullable().optional(),
});

const SettingsSchema = z.object({
  subscription_tier_display: z.string().optional(),
});

/**
 * How xAI names the account's plan to people ("X Premium+"), read from its
 * settings. Undefined when that cannot be read, so the card spells the tier
 * itself instead.
 */
async function tierDisplayName(
  accessToken: string,
): Promise<string | undefined> {
  const url =
    currentSetup().settingsURL ?? BUILT_IN_GROK_SIGN_IN_SETUP.settingsURL;
  if (!url) {
    return undefined;
  }
  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      return undefined;
    }
    const parsed = SettingsSchema.safeParse(await response.json());
    return parsed.success
      ? parsed.data.subscription_tier_display?.trim() || undefined
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A tier's identifier as words, for when xAI's own name for it could not be
 * read: `XPremiumPlus` reads "X Premium Plus", and the SuperGrok brand stays
 * one word.
 */
export function spellTier(tier: string): string {
  return tier
    .replaceAll(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4")
    .replaceAll(/\bSuper Grok\b/g, "SuperGrok")
    .trim();
}

const lastSubscriptionCheck = new Map<string, number>();

/**
 * Ask xAI which subscription each account has, or the one `accountId` names.
 * Any xAI account signs in, subscription or not, and one without is turned
 * away only when it asks a model for something, so the card says so up front
 * and the account lists no models. `recent` skips an account asked in the last
 * half minute, as opening Settings does. A failed answer leaves the last one
 * standing.
 */
export async function checkGrokSubscriptions({
  accountId,
  recent = false,
}: { accountId?: string; recent?: boolean } = {}): Promise<void> {
  const { userURL } = currentSetup();
  await Promise.all(
    registrations()
      .filter(
        (registration) =>
          registration.accessToken &&
          (accountId === undefined || registration.id === accountId) &&
          !(
            recent &&
            Date.now() - (lastSubscriptionCheck.get(registration.id) ?? 0) <
              SUBSCRIPTION_CHECK_EVERY_MS
          ),
      )
      .map(async (registration) => {
        lastSubscriptionCheck.set(registration.id, Date.now());
        try {
          const response = await fetch(userURL, {
            // The filter above kept only accounts holding a token.
            headers: {
              authorization: `Bearer ${registration.accessToken ?? ""}`,
            },
          });
          if (!response.ok) {
            log.warn(
              `Couldn't read the Grok account's subscription (${String(response.status)})`,
            );
            return;
          }
          const body: unknown = await response.json();
          // Only an answer that names the field holds an account back: one
          // that changed shape says nothing, and leaves the last answer.
          if (
            typeof body !== "object" ||
            body === null ||
            !("subscriptionTier" in body)
          ) {
            log.warn(
              "xAI's answer about the Grok plan had no subscriptionTier",
            );
            return;
          }
          const user = UserSchema.parse(body);
          const tier = user.subscriptionTier ?? null;
          const tierName =
            tier === null
              ? undefined
              : await tierDisplayName(registration.accessToken ?? "");
          await saveUnlessReplaced(registration, {
            ...registration,
            tier,
            ...(tierName && { tierName }),
          });
        } catch (error) {
          log.warn("Couldn't read the Grok account's subscription", error);
        }
      }),
  );
}

function noop() {
  // A change that wasn't saved is in the log.
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Start a sign-in: ask xAI for a device code, open its page in the browser
 * with the code filled in, and wait for the person to approve it there. An
 * account already signed in to is updated rather than listed twice, and with
 * `another` is the wrong account. `accountId` signs in to that account again,
 * and changes nothing here when somebody else comes back. Asking again while
 * one waits replaces it.
 */
export async function signInWithGrok({
  accountId,
  another = false,
  models,
  opensIn = "external",
}: {
  accountId?: string | undefined;
  another?: boolean | undefined;
  models: Pick<ModelAccess, "planSignIns">;
  opensIn?: PlanSignInOpensIn;
}): Promise<GrokSignInResult> {
  pending?.controller.abort();
  const controller = new AbortController();
  const { signal } = controller;
  try {
    pending = { controller };
    await getStore().requireSavable();
    const setup = await loadSignInSetup(models, signal);
    const device = DeviceCodeSchema.parse(
      await postForm(
        `${setup.issuer}/device/code`,
        {
          client_id: setup.clientId,
          referrer: setup.referrer,
          scope: setup.scope,
        },
        signal,
      ),
    );
    const verificationUri =
      device.verification_uri_complete ?? device.verification_uri;
    if (signal.aborted) {
      return { outcome: "canceled" };
    }
    pending = {
      code: { userCode: device.user_code, verificationUri },
      controller,
    };
    publisher.publish("grokAccount.changed", null);
    await models.planSignIns?.openPage({
      opensIn,
      provider: "grok",
      url: verificationUri,
    });

    const deadline = Date.now() + (device.expires_in ?? 300) * 1000;
    let interval = Math.max(device.interval ?? 5, 1) * 1000;
    while (!signal.aborted) {
      await sleep(interval, signal);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the sleep is awaited
      if (signal.aborted) {
        break;
      }
      if (Date.now() > deadline) {
        throw new Error("The Grok sign-in code expired. Try again.");
      }
      let tokens: z.output<typeof TokenResponseSchema>;
      try {
        tokens = TokenResponseSchema.parse(
          await postForm(
            `${setup.issuer}/token`,
            {
              client_id: setup.clientId,
              device_code: device.device_code,
              grant_type: DEVICE_GRANT,
            },
            signal,
          ),
        );
      } catch (error) {
        // A request that never reached xAI (`fetch` rejects with a TypeError)
        // says nothing about the code, so the wait goes on until it expires.
        if (error instanceof TypeError) {
          continue;
        }
        if (!(error instanceof TokenError)) {
          throw error;
        }
        if (error.code === "authorization_pending") {
          continue;
        }
        if (error.code === "slow_down") {
          interval += 5000;
          continue;
        }
        if (
          error.code === "access_denied" ||
          error.code === "authorization_denied"
        ) {
          return { outcome: "declined" };
        }
        throw error;
      }
      if (!tokens.refresh_token) {
        throw new Error("Grok sign-in left the account without a session");
      }
      // The person approved on xAI's page in a browser of their own; bring
      // them back to the app.
      const focusApp = () => {
        if (opensIn !== "app") {
          models.planSignIns?.focusApp();
        }
      };
      const all = registrations();
      const target = accountId ? registrationById(accountId) : undefined;
      const named = subjectOf(tokens);
      const here = all.find((candidate) => candidate.subject === named);
      if (
        target &&
        named !== undefined &&
        !target.subject.startsWith(UNNAMED_SUBJECT) &&
        target.subject !== named
      ) {
        focusApp();
        const claims = tokens.id_token ? readClaims(tokens.id_token) : {};
        return {
          outcome: "wrong-account",
          wrongAccount: {
            asked: labelFor(target, all),
            kind: "different-account",
            signedIn: here
              ? labelFor(here, all)
              : (claims.email ??
                claims.name ??
                GROK_ACCOUNT_PROVIDER_CONFIG.displayName),
          },
        };
      }
      const existing = here ?? target;
      const isAlreadyAdded = another && existing?.refreshToken !== undefined;
      // No claim names the account: every sign-in is an account of its own.
      const subject =
        named ?? existing?.subject ?? `${UNNAMED_SUBJECT}${ulid()}`;
      const registration = registrationFromTokens(
        tokens,
        {
          addedAt: existing?.addedAt ?? Date.now(),
          clientId: setup.clientId,
          id: existing?.id ?? AIProviderConfigIdSchema.parse(ulid()),
          issuer: setup.issuer,
          subject,
        },
        existing,
      );
      // Over whatever is stored now: the person's sign-in wins over any
      // answer still out for the tokens it replaces.
      await saveUnlessReplaced(registrationById(registration.id), registration);
      grantOf(registration.id).send({ type: "signedIn" });
      await checkGrokSubscriptions({ accountId: registration.id });
      focusApp();
      const saved = registrationById(registration.id) ?? registration;
      const account = accountStatus(saved, registrations());
      // The tokens are saved all the same: xAI may end the ones they follow.
      return isAlreadyAdded
        ? {
            outcome: "wrong-account",
            wrongAccount: {
              account: account.email ?? account.label,
              kind: "already-added",
            },
          }
        : { account, outcome: "signed-in" };
    }
    return { outcome: "canceled" };
  } catch (error) {
    if (signal.aborted) {
      return { outcome: "canceled" };
    }
    throw error;
  } finally {
    if (pending?.controller === controller) {
      pending = undefined;
      publisher.publish("grokAccount.changed", null);
    }
  }
}

/** Give up on the sign-in waiting on the browser, if there is one. */
export function cancelGrokSignIn() {
  pending?.controller.abort();
}

const UNUSABLE_REFRESH_CODES = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "refresh_token_expired",
  "token_expired",
]);

/**
 * Each account's grant (chatgpt-grant.ts), which holds its refresh clock and
 * runs one refresh at a time, since the refresh token rotates.
 */
const grants = new Map<string, Actor<typeof grantMachine>>();

function grantOf(id: string): Actor<typeof grantMachine> {
  const existing = grants.get(id);
  if (existing) {
    return existing;
  }
  const grant = createActor(
    grantMachine.provide({
      actions: {
        endSession: (_, { accessToken }) => {
          const stored = registrationById(id);
          if (stored?.accessToken === accessToken) {
            void saveUnlessReplaced(stored, withoutTokens(stored)).catch(noop);
          }
        },
      },
      actors: {
        refresh: fromPromise<RefreshOutcome, { id: string }>(({ input }) =>
          refreshTokens(input.id),
        ),
        revoke: fromPromise<{ revoked: boolean }, { id: string }>(({ input }) =>
          forgetAndRevoke(input.id),
        ),
      },
      delays: {
        refreshDelay: ({ context }) => {
          const registration = registrationById(context.id);
          if (!registration) {
            return MAX_REFRESH_BACKOFF_MS;
          }
          const due = (registration.expiresAt ?? 0) - REFRESH_MARGIN_MS;
          const backoff =
            context.failures === 0
              ? 0
              : Math.min(1000 * 2 ** context.failures, MAX_REFRESH_BACKOFF_MS);
          return Math.max(due - Date.now(), 1000, backoff);
        },
      },
      guards: {
        hasSession: ({ context }) =>
          Boolean(registrationById(context.id)?.refreshToken),
        isDue: ({ context }) => isDue(registrationById(context.id)),
      },
    }),
    { input: { id } },
  );
  grants.set(id, grant);
  grant.subscribe({
    complete: () => {
      if (grants.get(id) === grant) {
        grants.delete(id);
      }
    },
  });
  grant.start();
  return grant;
}

function isDue(registration: Registration | undefined): boolean {
  return (
    registration?.refreshToken !== undefined &&
    (registration.expiresAt ?? 0) - Date.now() < REFRESH_MARGIN_MS
  );
}

function withoutTokens(registration: Registration): Registration {
  return {
    addedAt: registration.addedAt,
    email: registration.email,
    id: registration.id,
    name: registration.name,
    subject: registration.subject,
  };
}

async function refreshTokens(id: string): Promise<RefreshOutcome> {
  const registration = registrationById(id);
  if (!registration?.refreshToken) {
    return "ended";
  }
  // The refresh token is bound to the client the account signed in through.
  const setup = currentSetup();
  const clientId = registration.clientId ?? setup.clientId;
  const issuer = registration.issuer ?? setup.issuer;
  try {
    const tokens = TokenResponseSchema.parse(
      await postForm(
        `${issuer}/token`,
        {
          client_id: clientId,
          grant_type: "refresh_token",
          refresh_token: registration.refreshToken,
        },
        AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      ),
    );
    return (await saveUnlessReplaced(
      registration,
      registrationFromTokens(tokens, registration, registration),
    ))
      ? "refreshed"
      : "replaced";
  } catch (error) {
    if (
      error instanceof TokenError &&
      UNUSABLE_REFRESH_CODES.has(error.code ?? "")
    ) {
      log.warn(
        `Grok session ended (${String(error.code)}); signing in again is required`,
      );
      // Gone from memory whether or not that was saved: the next launch finds
      // the spent token and ends the session again.
      return (await saveUnlessReplaced(
        registration,
        withoutTokens(registration),
      ).catch(() => true))
        ? "ended"
        : "replaced";
    }
    log.warn("Grok token refresh failed", error);
    return "failed";
  }
}

/**
 * Forget an account's tokens, then ask xAI to revoke its refresh token.
 * Sign-out waits on the answer, so it gives up after a few seconds and goes
 * on either way.
 */
async function forgetAndRevoke(id: string): Promise<{ revoked: boolean }> {
  const registration = registrationById(id);
  lastSubscriptionCheck.delete(id);
  if (!registration) {
    return { revoked: true };
  }
  // Not waited for: gone from memory at once, and one that couldn't be saved
  // comes back at the next launch with the token this revokes.
  void saveUnlessReplaced(registration, null).catch(noop);
  if (!registration.refreshToken) {
    return { revoked: true };
  }
  // The refresh token is bound to the client the account signed in through.
  const setup = currentSetup();
  try {
    const response = await fetch(
      `${registration.issuer ?? setup.issuer}/revoke`,
      {
        body: new URLSearchParams({
          client_id: registration.clientId ?? setup.clientId,
          token: registration.refreshToken,
          token_type_hint: "refresh_token",
        }),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
        signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
      },
    );
    return { revoked: response.ok };
  } catch (error) {
    log.warn("Grok token revocation failed", error);
    return { revoked: false };
  }
}

/**
 * Replace the access token of `accountId`, or of every account, if it has
 * already expired, and wait for it, so a request right after a long sleep or
 * a cold launch carries a good one. An id that names another provider's
 * config waits on nothing. Answers whether any token had expired, so a
 * refresh was asked for.
 */
export async function refreshExpiredGrokTokens(
  accountId?: string,
): Promise<boolean> {
  const expired = registrations().filter(
    (registration) =>
      (accountId === undefined || registration.id === accountId) &&
      registration.refreshToken &&
      (registration.expiresAt ?? 0) <= Date.now(),
  );
  await Promise.all(
    expired.map(async (registration) => {
      const grant = grantOf(registration.id);
      grant.send({ type: "refreshDue" });
      await waitFor(
        grant,
        (snapshot) => !snapshot.matches({ active: "refreshing" }),
        { timeout: EXPIRED_REFRESH_WAIT_MS },
      ).catch(() => {
        // A refresh still running past its wait is left to finish on its own.
      });
    }),
  );
  return expired.length > 0;
}

/**
 * Replace an access token the API refused with a 401, answering whether the
 * account now holds a different one to send again with. Another request may
 * have replaced it already; otherwise its grant refreshes it now, early or
 * not, one refresh at a time as ever. xAI rotates tokens, and a rotation
 * can leave a token refused before it expires.
 */
export async function replaceRefusedGrokToken(
  accountId: string,
  refusedAccessToken: string,
): Promise<boolean> {
  const holdsAnother = () => {
    const accessToken = registrationById(accountId)?.accessToken;
    return accessToken !== undefined && accessToken !== refusedAccessToken;
  };
  if (holdsAnother()) {
    return true;
  }
  if (!registrationById(accountId)?.refreshToken) {
    return false;
  }
  const grant = grantOf(accountId);
  grant.send({ type: "refreshDue" });
  await waitFor(
    grant,
    (snapshot) => !snapshot.matches({ active: "refreshing" }),
    { timeout: EXPIRED_REFRESH_WAIT_MS },
  ).catch(() => {
    // A refresh still running past its wait is left to finish on its own.
  });
  return holdsAnother();
}

/** Keep every account's token fresh, from the first read of them on. */
export function scheduleGrokRefresh(): void {
  for (const registration of registrations()) {
    grantOf(registration.id);
  }
}

/** Catch the tokens up after the machine wakes; see chatgpt-account.ts. */
export function refreshGrokAfterWake(): void {
  for (const registration of registrations()) {
    grantOf(registration.id).send({ type: "woke" });
  }
}

/** Sign out of one account and forget it. */
export async function signOutOfGrok({
  accountId,
}: {
  accountId: string;
}): Promise<void> {
  // An account whose removal isn't saved would be back at the next launch.
  await getStore().requireSavable();
  if (!registrationById(accountId)) {
    await getStore().remove("registrations", (id) => id === accountId);
    await forgetName(accountId);
    return;
  }
  const grant = grantOf(accountId);
  grant.send({ type: "signOut" });
  await waitFor(grant, (snapshot) => snapshot.status === "done");
  await forgetName(accountId);
}
