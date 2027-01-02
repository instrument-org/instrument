import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/electron";
import {
  AIProviderConfigIdSchema,
  APP_NAME,
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  type PlanSignInOpensIn,
  type SignInOutcome,
  type WrongAccount,
} from "@instrument-org/shared";
import {
  createHash,
  createPublicKey,
  randomBytes,
  type webcrypto,
  randomUUID,
  verify,
} from "node:crypto";
import { ulid } from "ulid";
import { type Actor, createActor, fromPromise, waitFor } from "xstate";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { type AccountPerson } from "../../types";
import { grantMachine, type RefreshOutcome } from "./chatgpt-grant";
import {
  BUILT_IN_SIGN_IN_SETUP,
  fetchSignInSetup,
  type SignInSetup,
  SignInSetupSchema,
} from "./chatgpt-sign-in-setup";
import { keyStore } from "./key-store";
import { createLoopbackSignIn } from "./loopback-sign-in";
import { type ModelAccess } from "./model-access";

/**
 * Sign in with ChatGPT for the user's own plans: an OAuth public client that
 * registers this installation as an agent host once per ChatGPT account, then
 * sends that account's access token as the bearer on Responses API requests.
 *
 * Each sign-in is a registration: one ChatGPT user in one workspace, with the
 * client id OpenAI issued for it and its own tokens. A person can hold several
 * (a personal plan and a work one, on the same email or not), and each is its
 * own provider config, so a chat runs on the account its model names. Nothing
 * here moves a request from one account to another: OpenAI's Sign in with
 * ChatGPT Terms forbid rotating accounts to get past usage limits.
 *
 * Tokens never leave the host: the gateway reads the current ones through
 * the synthesized provider configs, and main only seals the file they are
 * kept in (`keyStore`).
 */

const log = {
  error: (...args: unknown[]) => {
    console.error("[chatgpt-account]", ...args);
  },
  info: (...args: unknown[]) => {
    console.info("[chatgpt-account]", ...args);
  },
  warn: (...args: unknown[]) => {
    console.warn("[chatgpt-account]", ...args);
  },
};

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
// Long enough for a slow network; short enough that a hung request can't hold
// a sign-out waiting behind it.
const TOKEN_REQUEST_TIMEOUT_MS = 15 * 1000;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const TokenResponseSchema = z.object({
  access_token: z.string(),
  earliest_refresh_at: z.number().optional(),
  expires_in: z.number(),
  id_token: z.string().optional(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
});

const RegistrationSchema = z.object({
  accessToken: z.string().optional(),
  /** Unix milliseconds of the first sign-in, which orders the accounts. */
  addedAt: z.number(),
  /** Issued by OpenAI for this user and workspace on this host. */
  clientId: z.string(),
  // Unix milliseconds before which a refresh is refused.
  earliestRefreshAt: z.number().optional(),
  email: z.string().optional(),
  expiresAt: z.number().optional(),
  /** Ours, and the provider config id its models' URIs carry. */
  id: AIProviderConfigIdSchema,
  name: z.string().optional(),
  refreshToken: z.string().optional(),
  scopes: z.array(z.string()).default([]),
  /** The validated ID-token subject, which two workspaces of one user share. */
  subject: z.string(),
});
type Registration = z.output<typeof RegistrationSchema>;

const StoreSchema = z.object({
  // What the person calls each account, by its `id`, for those they named:
  // apart from the registrations, which every sign-in and refresh writes whole
  // and a build from before the names writes without what it doesn't know.
  accountNames: z.record(z.string(), z.string()).default({}),
  // One per installation, chosen before the first sign-in and never derived
  // from an account.
  hostId: z.string().optional(),
  // Keyed by `id`. A registration whose session ended elsewhere stays, without
  // tokens, so signing in to it again reuses its client id; signing out
  // removes it. One this build can't read is kept in the file as it is.
  registrations: z.record(z.string(), RegistrationSchema).default({}),
  // The last setup our API served, kept so refreshes and checks follow it
  // after a restart. One that no longer validates is dropped rather than
  // failing the whole store.
  signInSetup: SignInSetupSchema.optional().catch(undefined),
});
type StoreShape = z.output<typeof StoreSchema>;

const STORE = keyStore<StoreShape>({
  entries: { accountNames: z.string(), registrations: RegistrationSchema },
  fallback: () => ({ accountNames: {}, registrations: {} }),
  file: "chatgpt-account",
  log,
  parse: (json) => StoreSchema.parse(json),
});
STORE.onDidAnyChange(() => {
  scheduleRefresh();
  publisher.publish("chatgptAccount.changed", null);
  publisher.publish("connections.changed", null);
  publisher.publish("models.changed", null);
  publisher.publish("defaultModel.changed", null);
});

const signIns = createLoopbackSignIn<ChatGPTSignInResult>({
  onSettled: () => {
    publisher.publish("chatgptAccount.changed", null);
  },
  timedOut: () => new Error("ChatGPT sign-in timed out"),
  timeoutMs: SIGN_IN_TIMEOUT_MS,
});

/** Where the newest sign-in's page opened, which its callback page is written for. */
let signInOpensIn: PlanSignInOpensIn = "external";

export function chatGPTSignInOpensIn() {
  return signInOpensIn;
}

const VERIFY_EVERY_MS = 30 * 1000;
const lastVerifiedAt = new Map<string, number>();

export type ChatGPTAccountState = "plan-disabled" | "signed-in" | "signed-out";

export interface ChatGPTAccountStatus {
  /** The account's own address, whatever the person calls it. */
  address?: string;
  email?: string;
  id: string;
  /** What the account is called wherever accounts sit side by side: its `name`, else its address. */
  label: string;
  /** What the person calls it, where they named it. */
  name?: string;
  /** The plan as a person reads it, such as "Plus", when its token names one we know. */
  plan?: string;
  state: ChatGPTAccountState;
}

export interface ChatGPTAccountsStatus {
  /** In the order they were first signed in to. */
  accounts: ChatGPTAccountStatus[];
  signingIn: boolean;
}

/**
 * How a sign-in ended, and the account it landed on when it signed in. A
 * sign-in that went wrong rejects instead, with what went wrong.
 */
export type ChatGPTSignInResult =
  | {
      account?: ChatGPTAccountStatus;
      outcome: Exclude<
        SignInOutcome,
        "expired" | "failed" | "sign-up-refused" | "wrong-account"
      >;
    }
  | {
      account?: undefined;
      outcome: "wrong-account";
      wrongAccount: WrongAccount;
    };

/**
 * A provider config for each account that may use its plan. The token in each
 * is whatever is current; one close to expiring starts a refresh so the next
 * request carries the replacement.
 */
export function chatGPTAccountProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const all = registrations();
  return all.flatMap((registration) => {
    if (
      !registration.accessToken ||
      !registration.scopes.includes(currentSetup().planScope)
    ) {
      return [];
    }
    if (isDue(registration)) {
      grantOf(registration.id).send({ type: "refreshDue" });
    }
    return [
      {
        ...CHATGPT_ACCOUNT_PROVIDER_CONFIG,
        apiKey: registration.accessToken,
        cacheIdentifier: `chatgpt-account-${registration.id}`,
        displayName:
          all.length === 1
            ? CHATGPT_ACCOUNT_PROVIDER_CONFIG.displayName
            : labelFor(registration, all),
        id: registration.id,
      },
    ];
  });
}

/** Whether the ChatGPT accounts kept here could be read: until they are, one signed in may be missing from what lists them. */
export function chatGPTAccountsRead(): boolean {
  return getStore().isRead();
}

/** Whose each ChatGPT account kept here is, as OpenAI names them, signed in or not. */
export function chatGPTAccountSubjects() {
  return registrations().map(({ id, subject }) => ({ id, subject }));
}

/** Everyone a ChatGPT account kept here names, signed in or not. */
export function chatGPTAccountPeople(): AccountPerson[] {
  return registrations().flatMap((registration) =>
    registration.email
      ? [
          {
            email: registration.email,
            name: registration.name,
            providerConfigId: registration.id,
            signedIn: registration.refreshToken !== undefined,
            type: CHATGPT_ACCOUNT_PROVIDER_CONFIG.type,
          },
        ]
      : [],
  );
}

/**
 * The accounts signed out without the person asking: signing out forgets an
 * account, so one kept without its tokens is one whose session ended.
 */
export function signedOutChatGPTAccounts() {
  const all = registrations();
  return all
    .filter((registration) => !registration.refreshToken)
    .map((registration) => ({
      id: registration.id,
      ...(all.length > 1 && { label: labelFor(registration, all) }),
      type: CHATGPT_ACCOUNT_PROVIDER_CONFIG.type,
    }));
}

export function chatGPTAccountsStatus(): ChatGPTAccountsStatus {
  const all = registrations();
  return {
    accounts: all.map((registration) => accountStatus(registration, all)),
    signingIn: signIns.isWaiting(),
  };
}

/**
 * Whether each account's session still stands, asked of the API. A
 * disconnect in ChatGPT's settings reaches us only as a refused request, so
 * the settings card asks when it opens rather than showing a session that
 * ended elsewhere as signed in.
 */
export async function verifyAccounts(): Promise<void> {
  await Promise.all(
    registrations().map((registration) => verifyAccount(registration.id)),
  );
}

async function verifyAccount(id: string): Promise<void> {
  let registration = registrationById(id);
  if (
    !registration?.accessToken ||
    Date.now() - (lastVerifiedAt.get(id) ?? 0) < VERIFY_EVERY_MS
  ) {
    return;
  }
  lastVerifiedAt.set(id, Date.now());
  // A refused expired token says nothing about the session, which the
  // refresh token still holds, so an old one is replaced before asking. A
  // refresh that could not finish leaves the question for the next time.
  if (isDue(registration)) {
    const grant = grantOf(id);
    grant.send({ type: "refreshDue" });
    await waitFor(
      grant,
      (snapshot) => !snapshot.matches({ active: "refreshing" }),
    );
    registration = registrationById(id);
    if (
      !registration?.accessToken ||
      (registration.expiresAt ?? 0) <= Date.now()
    ) {
      return;
    }
  }
  try {
    if (!(await isRefused(registration.accessToken))) {
      return;
    }
    // A token can be refused while the refresh token still holds the session,
    // so only the token a refresh brings back answers for it. A session the
    // refresh found ended is signed out by its grant.
    const wasReplaced = await replaceRefusedToken(id, registration.accessToken);
    const accessToken = registrationById(id)?.accessToken;
    if (wasReplaced && accessToken && (await isRefused(accessToken))) {
      log.warn("ChatGPT refused a session; signing in again is required");
      grantOf(id).send({ accessToken, type: "sessionRefused" });
    }
  } catch (error) {
    // Offline says nothing about the session.
    log.warn("Couldn't check the ChatGPT session", error);
  }
}

/** Whether the API answers a token with a 401. */
async function isRefused(accessToken: string): Promise<boolean> {
  const { status } = await fetch(`${currentSetup().resource}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return status === 401;
}

/**
 * The plan the account's access token names (`plus`, `pro`, `free`), for a
 * label only: whether the plan may be used here is the API's answer.
 */
export function chatGPTAccountPlan(id: string): string | undefined {
  const payload = registrationById(id)?.accessToken?.split(".")[1];
  if (!payload) {
    return undefined;
  }
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const parsed = z
      .object({
        "https://api.openai.com/auth": z.object({
          chatgpt_plan_type: z.string(),
        }),
      })
      .safeParse(claims);
    return parsed.success
      ? parsed.data["https://api.openai.com/auth"].chatgpt_plan_type
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ChatGPT's plans by the name its tokens give them, as OpenAI words them:
 * the names are the ones Codex reads, with its several workspace plans under
 * the two OpenAI sells.
 */
const PLAN_NAMES = new Map([
  ["business", "Business"],
  ["edu", "Edu"],
  ["edu_plus", "Edu"],
  ["edu_pro", "Edu"],
  ["education", "Edu"],
  ["ent26", "Enterprise"],
  ["enterprise", "Enterprise"],
  ["enterprise_cbp_automation", "Enterprise"],
  ["enterprise_cbp_usage_based", "Enterprise"],
  ["finserv", "Enterprise"],
  ["free", "Free"],
  ["go", "Go"],
  ["hc", "Enterprise"],
  ["hc_consumption", "Enterprise"],
  ["law", "Enterprise"],
  ["plus", "Plus"],
  ["pro", "Pro"],
  ["prolite", "Pro"],
  ["promax", "Pro"],
  ["self_serve_business_prolite", "Business"],
  ["self_serve_business_usage_based", "Business"],
  ["team", "Business"],
]);

function accountStatus(
  registration: Registration,
  all: Registration[],
): ChatGPTAccountStatus {
  const name = nameOf(registration.id);
  const plan = PLAN_NAMES.get(chatGPTAccountPlan(registration.id) ?? "");
  return {
    ...(registration.email && { address: registration.email }),
    email: registration.email,
    id: registration.id,
    label: labelFor(registration, all),
    ...(name && { name }),
    ...(plan && { plan }),
    state: !registration.refreshToken
      ? "signed-out"
      : registration.scopes.includes(currentSetup().planScope)
        ? "signed-in"
        : "plan-disabled",
  };
}

/**
 * The person's name for the account, or its email, numbered from the second
 * registration on that email: one ChatGPT user registers once per workspace, and nothing OpenAI returns
 * names the workspace.
 */
export function labelFor(
  registration: Pick<Registration, "email" | "id">,
  all: Pick<Registration, "email" | "id">[],
): string {
  const name = nameOf(registration.id);
  if (name) {
    return name;
  }
  const email = registration.email ?? "ChatGPT account";
  const sameEmail = all.filter(
    (candidate) => candidate.email === registration.email,
  );
  const position = sameEmail.findIndex(
    (candidate) => candidate.id === registration.id,
  );
  return position > 0 ? `${email} (${String(position + 1)})` : email;
}

/** What the person calls an account, where they named it. */
function nameOf(id: string): string | undefined {
  return getStore().get("accountNames")[id];
}

/** Names an account, or takes its name away where `name` is empty. */
export async function setChatGPTAccountName({
  accountId,
  name,
}: {
  accountId: string;
  name: string;
}): Promise<void> {
  const store = getStore();
  await store.requireSavable();
  if (!registrationById(accountId)) {
    throw new Error("No ChatGPT account has this id");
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
export async function loadChatGPTAccounts({
  keyFiles,
}: Pick<ModelAccess, "keyFiles">): Promise<void> {
  await STORE.load(keyFiles);
}

function hostId(): string {
  const store = getStore();
  const existing = store.get("hostId");
  if (existing) {
    return existing;
  }
  const created = `urn:uuid:${randomUUID()}`;
  // A sign-in saves the whole file again, this with it.
  void store.set("hostId", created).catch(noop);
  return created;
}

/** The setup to follow now: the last one our API served, or the built-in one. */
function currentSetup(): SignInSetup {
  return getStore().get("signInSetup") ?? BUILT_IN_SIGN_IN_SETUP;
}

/**
 * Asks our API for the current setup before a sign-in, keeping what it serves
 * for later refreshes. When it cannot answer, the last one it served stands.
 */
async function loadSignInSetup(
  models: Pick<ModelAccess, "planSignIns">,
): Promise<SignInSetup> {
  const fetched = await fetchSignInSetup(models);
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
 * Otherwise the grant was replaced while the request was out (a sign-out
 * removed it, or a sign-in brought new tokens), the answer describes a grant
 * that is gone, and writing it would bring back tokens the user signed out of
 * or overwrite the ones they just signed in with. Answers whether it wrote,
 * and fails where the write wasn't kept on disk (`KeyStore.set`).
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
    log.info(
      "ChatGPT grant changed while a request was out; dropping its answer",
    );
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
        error: z
          .union([z.string(), z.object({ code: z.string().optional() })])
          .optional(),
        error_description: z.string().optional(),
      })
      .safeParse(body);
    const error = parsed.success ? parsed.data.error : undefined;
    const code = typeof error === "string" ? error : error?.code;
    super(
      `ChatGPT token request failed (${String(status)}${code ? `, ${code}` : ""})`,
    );
    this.code = code;
  }
}

/**
 * Hand ChatGPT's redirect to the sign-in waiting for it. Resolves once the
 * sign-in has finished, so the page the browser lands on can say how it went;
 * undefined when no sign-in is waiting or the redirect carries another
 * `state`.
 */
export function receiveChatGPTCallback(
  params: URLSearchParams,
): Promise<ChatGPTSignInResult> | undefined {
  return signIns.receive(params);
}

/**
 * Start a sign-in in the user's browser: to the account `accountId` names,
 * which reuses its registration, or else to whichever account the browser
 * signs in to, which registers it unless this host already has. With
 * `another`, one signed in here already is the wrong account. Asking again
 * while one is waiting replaces it, so a tab that was closed or never opened
 * is got past by continuing again rather than by canceling first.
 */
export function signInWithChatGPT({
  accountId,
  another = false,
  models,
  opensIn = "external",
  redirectURI,
}: {
  accountId?: string;
  another?: boolean;
  models: Pick<ModelAccess, "planSignIns">;
  opensIn?: PlanSignInOpensIn;
  /** Where the browser comes back to, on main's sign-in callback server. */
  redirectURI: string;
}): Promise<ChatGPTSignInResult> {
  const grant =
    accountId && registrationById(accountId) ? grantOf(accountId) : undefined;
  signInOpensIn = opensIn;
  const promise = signIns.start(({ received, state }) => {
    grant?.send({ type: "signInStarted" });
    return runSignIn({
      accountId,
      another,
      models,
      opensIn,
      received,
      redirectURI,
      state,
    }).finally(() => {
      // A sign-in that landed has told its grant; this one ended without.
      grant?.send({ type: "signInEnded" });
    });
  });
  publisher.publish("chatgptAccount.changed", null);
  return promise;
}

/**
 * Give up on the sign-in waiting on the browser, if there is one: it settles
 * as canceled, and the browser's redirect, should it still come, is refused.
 */
export function cancelChatGPTSignIn() {
  signIns.supersede();
}

function registrationFromTokens(
  tokens: z.output<typeof TokenResponseSchema>,
  identity: Pick<Registration, "addedAt" | "clientId" | "id" | "subject"> &
    Pick<Partial<Registration>, "email" | "name">,
  previous?: Registration,
): Registration {
  const now = Date.now();
  return {
    accessToken: tokens.access_token,
    addedAt: identity.addedAt,
    clientId: identity.clientId,
    earliestRefreshAt:
      tokens.earliest_refresh_at === undefined
        ? undefined
        : tokens.earliest_refresh_at * 1000,
    email: identity.email ?? previous?.email,
    expiresAt: now + tokens.expires_in * 1000,
    id: identity.id,
    name: identity.name ?? previous?.name,
    refreshToken: tokens.refresh_token ?? previous?.refreshToken,
    scopes: tokens.scope ? tokens.scope.split(" ") : (previous?.scopes ?? []),
    subject: identity.subject,
  };
}

function noop() {
  // A refresh still running past its wait is left to finish on its own, and
  // a change that wasn't saved is in the log.
}

async function postToken(tokenUrl: string, form: Record<string, string>) {
  const response = await fetch(tokenUrl, {
    body: new URLSearchParams(form),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
    signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
  });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new TokenError(response.status, body);
  }
  return TokenResponseSchema.parse(body);
}

async function runSignIn({
  accountId,
  another,
  models,
  opensIn,
  received,
  redirectURI,
  state,
}: {
  accountId: string | undefined;
  another: boolean;
  models: Pick<ModelAccess, "planSignIns">;
  opensIn: PlanSignInOpensIn;
  received: Promise<null | URLSearchParams>;
  redirectURI: string;
  state: string;
}): Promise<ChatGPTSignInResult> {
  // A sign-in given up while the setup was on its way opens no browser. The
  // timeout's rejection is caught here as well as below, where it is reported.
  // Nor does one whose account couldn't be saved.
  const setup = await Promise.race([
    getStore()
      .requireSavable()
      .then(() => loadSignInSetup(models)),
    received.then(
      () => undefined,
      () => undefined,
    ),
  ]);
  if (!setup) {
    return { outcome: "canceled" };
  }
  const target = accountId ? registrationById(accountId) : undefined;
  const clientId = target?.clientId ?? setup.dynamicClientId;
  const nonce = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());

  const params = new URLSearchParams({
    ...setup.authorizeParams,
    client_id: clientId,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ext_agent_host_id: hostId(),
    nonce,
    redirect_uri: redirectURI,
    resource: setup.resource,
    response_type: "code",
    scope: setup.scopes.join(" "),
    state,
  });
  if (clientId === setup.dynamicClientId) {
    params.set("agent_name_hint", APP_NAME);
  } else if (target?.email) {
    params.set("login_hint", target.email);
  }
  if (target?.scopes.length && !target.scopes.includes(setup.planScope)) {
    // Asked again after the plan was declined: show the consent screen.
    params.set("prompt", "consent");
  }
  await models.planSignIns?.openPage({
    opensIn,
    provider: "chatgpt",
    url: `${setup.authorizeUrl}?${params.toString()}`,
  });

  const callback = await received;
  if (!callback) {
    return { outcome: "canceled" };
  }
  const error = callback.get("error");
  if (error) {
    if (error === "access_denied") {
      return { outcome: "declined" };
    }
    throw new Error(
      `ChatGPT sign-in failed: ${callback.get("error_description") ?? error}`,
    );
  }
  const code = callback.get("code");
  if (!code) {
    throw new Error("The sign-in response carried no authorization code");
  }
  const callbackClientId = callback.get("client_id");
  let issuedClientId = clientId;
  if (clientId === setup.dynamicClientId) {
    if (!callbackClientId) {
      throw new Error("ChatGPT did not finish registering this app");
    }
    issuedClientId = callbackClientId;
  } else if (callbackClientId && callbackClientId !== clientId) {
    throw new Error("The sign-in came back for a different registration");
  }

  const tokens = await postToken(setup.tokenUrl, {
    client_id: issuedClientId,
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: redirectURI,
    resource: setup.resource,
  });
  if (!tokens.id_token) {
    throw new Error("ChatGPT returned no ID token");
  }
  const claims = await validateIdToken(tokens.id_token, {
    clientId: issuedClientId,
    nonce,
    setup,
  });
  if (target && claims.sub !== target.subject) {
    const all = registrations();
    const here = all.find((candidate) => candidate.subject === claims.sub);
    return {
      outcome: "wrong-account",
      wrongAccount: {
        asked: labelFor(target, all),
        kind: "different-account",
        signedIn: here
          ? labelFor(here, all)
          : (claims.email ?? CHATGPT_ACCOUNT_PROVIDER_CONFIG.displayName),
      },
    };
  }

  // A registration OpenAI handed back again, for an account this host already
  // knows, updates that account rather than listing it twice.
  const existing =
    target ??
    registrations().find((candidate) => candidate.clientId === issuedClientId);
  const isAlreadyAdded =
    another &&
    existing !== undefined &&
    accountStatus(existing, registrations()).state === "signed-in";
  const registration = registrationFromTokens(
    tokens,
    {
      addedAt: existing?.addedAt ?? Date.now(),
      clientId: issuedClientId,
      email: claims.email,
      id: existing?.id ?? AIProviderConfigIdSchema.parse(ulid()),
      name: claims.name,
      subject: claims.sub,
    },
    existing,
  );
  // Over whatever is stored now: the user's sign-in wins over any answer
  // still out for the tokens it replaces.
  await saveUnlessReplaced(registrationById(registration.id), registration);
  grantOf(registration.id).send({ type: "signedIn" });
  const account = accountStatus(registration, registrations());
  if (account.state === "signed-out") {
    // Tokens with no refresh token: a session that ends within the hour.
    throw new Error("ChatGPT sign-in left the account without a session");
  }
  // The tokens are saved all the same: OpenAI may end the ones they follow.
  if (isAlreadyAdded) {
    return {
      outcome: "wrong-account",
      wrongAccount: {
        account: account.email ?? account.label,
        kind: "already-added",
      },
    };
  }
  return {
    account,
    outcome: account.state === "plan-disabled" ? "plan-off" : "signed-in",
  };
}

const UNUSABLE_REFRESH_CODES = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
  "token_expired",
]);

/**
 * Each account's grant (chatgpt-grant.ts), which holds its refresh clock and
 * runs one refresh at a time: the refresh token rotates, so two racing
 * requests would spend it twice and lose the session.
 */
const grants = new Map<string, Actor<typeof grantMachine>>();
/** The longest wait between refreshes that keep failing. */
const MAX_REFRESH_BACKOFF_MS = 5 * 60 * 1000;

/** The account's grant, started on first use; it ends with a sign-out. */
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
          return registration
            ? refreshDelayMs({
                account: registration,
                failures: context.failures,
                now: Date.now(),
              })
            : MAX_REFRESH_BACKOFF_MS;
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

/** Whether an account's access token is close enough to expiring to replace now. */
function isDue(registration: Registration | undefined): boolean {
  return (
    registration?.refreshToken !== undefined &&
    (registration.expiresAt ?? 0) - Date.now() < REFRESH_MARGIN_MS
  );
}

/** The longest a request waits on a refresh before going out without it. */
const EXPIRED_REFRESH_WAIT_MS = 10 * 1000;

/**
 * Replace the access token of `accountId`, or of every account without one,
 * if it has already expired, and wait for it. A launch after the app was
 * closed for over an hour finds every token expired and the refresh timers
 * not yet fired, so a request read from the configs right away would carry a
 * token the API refuses. An id that names no account, such as another
 * provider's config, waits on nothing. Answers whether any token had
 * expired, so a refresh was asked for.
 */
export async function refreshExpiredTokens(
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
      ).catch(noop);
    }),
  );
  return expired.length > 0;
}

/**
 * Replace an access token the API refused with a 401, answering whether the
 * account now holds a different one to send again with. Another request may
 * have replaced it already; otherwise its grant refreshes it now, early or
 * not, one refresh at a time as ever. ChatGPT rotates tokens, and a rotation
 * can leave a token refused before it expires.
 */
export async function replaceRefusedToken(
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
export function scheduleRefresh(): void {
  for (const registration of registrations()) {
    grantOf(registration.id);
  }
}

/**
 * How long until the next refresh: a margin before the token expires, never
 * before the server allows one, never sooner than a second, and later the
 * more refreshes in a row have failed.
 */
export function refreshDelayMs({
  account,
  failures,
  now,
}: {
  account: Pick<Registration, "earliestRefreshAt" | "expiresAt">;
  /** Refreshes that failed in a row. */
  failures: number;
  now: number;
}): number {
  const due = Math.max(
    (account.expiresAt ?? 0) - REFRESH_MARGIN_MS,
    account.earliestRefreshAt ?? 0,
  );
  // A refresh that failed leaves the token as due as it was, so without a
  // growing wait the next try would come every second for as long as the
  // network or the server is down.
  const backoff =
    failures === 0 ? 0 : Math.min(1000 * 2 ** failures, MAX_REFRESH_BACKOFF_MS);
  return Math.max(due - now, 1000, backoff);
}

/**
 * Catch the tokens up after the machine wakes. The refresh timers count on a
 * clock that stops while the machine sleeps, so after a sleep longer than a
 * token's hour one is still waiting for a token that has already expired, and
 * the first request after waking would carry it. A token still good is left
 * to a timer counted again from now.
 */
export function refreshAfterWake(): void {
  for (const registration of registrations()) {
    grantOf(registration.id).send({ type: "woke" });
  }
}

/** Sign out of one account and forget it. */
export async function signOutOfChatGPT({
  accountId,
}: {
  accountId: string;
}): Promise<{ revoked: boolean }> {
  // An account whose removal isn't saved would be back at the next launch.
  await getStore().requireSavable();
  if (!registrationById(accountId)) {
    // One this build can't read has no token here to revoke.
    await getStore().remove("registrations", (id) => id === accountId);
    await forgetName(accountId);
    return { revoked: true };
  }
  const grant = grantOf(accountId);
  // A refresh out when this is asked is waited for, so the token revoked is
  // the one it brought back.
  grant.send({ type: "signOut" });
  const done = await waitFor(grant, (snapshot) => snapshot.status === "done");
  await forgetName(accountId);
  return done.output ?? { revoked: false };
}

/**
 * Forgets the account and revokes its refresh token. Gone from the store
 * before the revocation is asked, so nothing that starts meanwhile can spend
 * the token or keep it.
 */
async function forgetAndRevoke(id: string): Promise<{ revoked: boolean }> {
  const registration = registrationById(id);
  lastVerifiedAt.delete(id);
  if (!registration) {
    return { revoked: true };
  }
  // Not waited for: gone from memory at once, and one that couldn't be saved
  // comes back at the next launch with the token this revokes.
  void saveUnlessReplaced(registration, null).catch(noop);
  if (!registration.refreshToken) {
    return { revoked: true };
  }
  try {
    const discovery = await openIdConfiguration(currentSetup().discoveryUrl);
    const response = await fetch(discovery.revocation_endpoint, {
      body: new URLSearchParams({
        client_id: registration.clientId,
        token: registration.refreshToken,
        token_type_hint: "refresh_token",
      }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    });
    return { revoked: response.ok };
  } catch (error) {
    log.warn("ChatGPT token revocation failed", error);
    return { revoked: false };
  }
}

/** One refresh of an account's tokens; its grant runs one at a time. */
async function refreshTokens(id: string): Promise<RefreshOutcome> {
  const registration = registrationById(id);
  if (!registration?.refreshToken) {
    return "ended";
  }
  if (
    registration.earliestRefreshAt &&
    Date.now() < registration.earliestRefreshAt
  ) {
    return "not-yet";
  }
  try {
    const { resource, tokenUrl } = currentSetup();
    const tokens = await postToken(tokenUrl, {
      client_id: registration.clientId,
      grant_type: "refresh_token",
      refresh_token: registration.refreshToken,
      resource,
    });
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
        `ChatGPT session ended (${String(error.code)}); signing in again is required`,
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
    // A network or server failure keeps the credentials for the next try.
    log.warn("ChatGPT token refresh failed", error);
    return "failed";
  }
}

function withoutTokens(registration: Registration): Registration {
  return {
    addedAt: registration.addedAt,
    clientId: registration.clientId,
    email: registration.email,
    id: registration.id,
    name: registration.name,
    // Kept so a later sign-in knows whether the plan was declined last time.
    scopes: registration.scopes,
    subject: registration.subject,
  };
}

const DiscoverySchema = z.object({
  issuer: z.string(),
  jwks_uri: z.string(),
  revocation_endpoint: z.string(),
});

// Keyed by its URL, so a setup that moves discovery is followed.
let discoveryCache: null | {
  promise: Promise<z.output<typeof DiscoverySchema>>;
  url: string;
} = null;

function openIdConfiguration(url: string) {
  if (discoveryCache?.url !== url) {
    const promise = fetch(url)
      .then((response) => response.json())
      .then((body) => DiscoverySchema.parse(body))
      .catch((error: unknown) => {
        if (discoveryCache?.promise === promise) {
          discoveryCache = null;
        }
        throw error;
      });
    discoveryCache = { promise, url };
  }
  return discoveryCache.promise;
}

const IdTokenClaimsSchema = z.object({
  aud: z.union([z.string(), z.array(z.string())]),
  email: z.string().optional(),
  exp: z.number(),
  iss: z.string(),
  name: z.string().optional(),
  nonce: z.string().optional(),
  sub: z.string(),
});

function base64url(buffer: Buffer): string {
  return buffer.toString("base64url");
}

async function validateIdToken(
  token: string,
  {
    clientId,
    nonce,
    setup,
  }: { clientId: string; nonce: string; setup: SignInSetup },
) {
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  if (!headerPart || !payloadPart || !signaturePart) {
    throw new Error("Malformed ID token");
  }
  const header = z
    .object({ alg: z.string(), kid: z.string().optional() })
    .parse(JSON.parse(Buffer.from(headerPart, "base64url").toString()));
  if (header.alg !== "RS256") {
    throw new Error(`Unexpected ID token algorithm ${header.alg}`);
  }
  const discovery = await openIdConfiguration(setup.discoveryUrl);
  const jwks = z
    .object({ keys: z.array(z.looseObject({ kid: z.string().optional() })) })
    .parse(await fetch(discovery.jwks_uri).then((response) => response.json()));
  const jwk = jwks.keys.find((key) => key.kid === header.kid);
  if (!jwk) {
    throw new Error("No signing key matches the ID token");
  }
  const valid = verify(
    "RSA-SHA256",
    Buffer.from(`${headerPart}.${payloadPart}`),
    // A JWKS entry, which is the JWK shape node's key import reads.
    createPublicKey({ format: "jwk", key: jwk as webcrypto.JsonWebKey }),
    Buffer.from(signaturePart, "base64url"),
  );
  if (!valid) {
    throw new Error("The ID token's signature is invalid");
  }
  const claims = IdTokenClaimsSchema.parse(
    JSON.parse(Buffer.from(payloadPart, "base64url").toString()),
  );
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== discovery.issuer && claims.iss !== setup.issuer) {
    throw new Error("The ID token came from an unexpected issuer");
  }
  if (!audiences.includes(clientId)) {
    throw new Error("The ID token was issued to a different client");
  }
  if (claims.exp * 1000 < Date.now()) {
    throw new Error("The ID token has expired");
  }
  if (claims.nonce !== nonce) {
    throw new Error("The ID token does not match this sign-in");
  }
  return claims;
}
