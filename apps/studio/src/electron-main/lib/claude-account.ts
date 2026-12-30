import { openPlanSignInPage } from "@/electron-main/lib/plan-sign-in-page";
import {
  currentCopy,
  downloadClaudeCode,
  installedCopy,
  wantedRelease,
} from "@/electron-main/lib/claude-code-download";
import { claudeSignInMachine } from "@/electron-main/lib/claude-sign-in";
import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import { lostClaudeSignIn } from "@/electron-main/lib/lost-claude-sign-in";
import { noteSignedOut, signedOutAccounts } from "@/electron-main/lib/notices";
import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import {
  type AIGatewayProviderConfig,
  claudeCodeEnvironment,
  fetchClaudeAccountUsage,
  startClaudeCodeSignIn,
  UnusableCodeError,
} from "@instrument-org/ai-gateway/electron";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  AIProviderConfigIdSchema,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  type PlanSignInOpensIn,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import { execFile } from "node:child_process";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { createActor, fromPromise, waitFor } from "xstate";
import { z } from "zod";

import { recordPersonAction } from "./actions";

const log = createScopedLogger("claude-account");
const run = promisify(execFile);

/** Re-checked at most this often, however often a window takes focus. */
const REFRESH_INTERVAL_MS = 5000;

/** How long a refused code waits for the sign-in replacing it to start. */
const REPLACE_WAIT_MS = 30_000;

/**
 * The first account's id, which is also its folder's name and the provider
 * config id its models' URIs carry. Every account after it is
 * `claude-account-<suffix>`, in a folder of that name under
 * `WORKSPACE_MACHINE_ENTRIES.claudeAccounts`.
 */
const FIRST_ACCOUNT_ID = CLAUDE_ACCOUNT_PROVIDER_CONFIG.id;

/** What `claude auth status` prints, read without touching any credential. */
const AuthStatusSchema = z.object({
  authMethod: z.string().optional(),
  email: z.string().nullish(),
  loggedIn: z.boolean(),
  orgId: z.string().nullish(),
  orgName: z.string().nullish(),
  subscriptionType: z.string().nullish(),
});

/**
 * Our copy of Claude Code being installed, or why the last try failed.
 * Undefined while nothing is under way.
 */
type ClaudeCodeInstall =
  | { failed: string; state: "failed" }
  | { received: number; state: "downloading"; total: number };

/** What our copy of Claude Code said of one account folder's sign-in. */
type SignInReading =
  | {
      /** Signed in once, but the sign-in has run out and needs doing again. */
      expired?: boolean;
      kind: "signed-out";
      /** What the account was called while it was signed in, when known. */
      label?: string;
    }
  // Signed in, but to an API key or a cloud provider rather than a plan.
  | { authMethod: string; kind: "not-a-plan" }
  | {
      email: string | undefined;
      kind: "signed-in";
      orgId: string | undefined;
      orgName: string | undefined;
      plan: string | undefined;
    };

/** One Claude account kept here, signed in or needing a sign-in again. */
export type ClaudeAccount = SignInReading & {
  id: string;
  /** What the account is called wherever accounts sit side by side. */
  label: string;
};

/**
 * What our copy of Claude Code said at the last status read, as one
 * account: the first signed in, else the first that needs a sign-in again.
 */
type ClaudeCodeReading = {
  /** Whether this platform has a Claude Code build we can install. */
  canInstall: boolean;
} & ({ kind: "not-installed" } | ({ executablePath: string } & SignInReading));

export type ClaudeAccountStatus = ClaudeCodeReading & {
  /**
   * Every account kept here, in the order they were first signed in to. A
   * folder whose sign-in never finished, or was signed out of, is not one.
   */
  accounts: ClaudeAccount[];
  install: ClaudeCodeInstall | undefined;
  /**
   * Anthropic's sign-in page for another device, while a sign-in waits: it
   * ends on a code the person pastes back here.
   */
  signInLink: string | undefined;
  /**
   * Claude Code stored a sign-in, and the account is being read back from it.
   * Still `signingIn`, so the app holds rather than showing the account as it
   * was before.
   */
  finishing: boolean;
  /** A sign-in is open in the browser, waiting on the person, or finishing. */
  signingIn: boolean;
  /** The account the sign-in under way is for, while one is. */
  signingInTo: string | undefined;
};

let executablePath: string | undefined;
let isBuiltForHere: boolean | undefined;
/** Each account folder's last reading, in the order they were first signed in to. */
let readings = new Map<string, SignInReading>();
/**
 * Account folders Claude Code could not answer for at the last read, which
 * keep their reading before it and are never reused for a new account.
 */
let unreadable = new Set<string>();
let install: ClaudeCodeInstall | undefined;
let lastRefresh = 0;
/** Whether every account folder has been read, at the last read or one before it (`claudeAccountsRead`). */
let accountsRead = false;
let refreshing: Promise<ClaudeAccountStatus> | undefined;
let finishing = false;
/** The account the person is signing out of, so signed out is what they asked for. */
let signingOut: string | undefined;
/** The account folder the newest sign-in is for. */
let signInTarget: string = FIRST_ACCOUNT_ID;
/** Where the newest sign-in's page opened: one outside the app brings the window forward as it lands. */
let signInOpensIn: PlanSignInOpensIn = "external";

const signIn = createActor(
  claudeSignInMachine.provide({
    actions: {
      cancelSignIn: (_, { signIn: running }) => {
        running?.cancel();
      },
      ended: () => {
        void refreshClaudeAccountStatus({ force: true }).then(() => {
          finishing = false;
          announce();
          if (
            readings.get(signInTarget)?.kind === "signed-in" &&
            signInOpensIn !== "app"
          ) {
            focusAppWindow();
          }
        });
      },
      // Forward at once, while the status is still being read back from
      // Claude Code: that read takes seconds, and the person who just pressed
      // Authorize is looking at the browser until the app comes back.
      landed: () => {
        finishing = true;
        if (signInOpensIn !== "app") {
          focusAppWindow();
        }
      },
    },
    actors: {
      completion: fromPromise(({ input }) =>
        input.signIn.completion.catch((error: unknown) => {
          log.info("Claude sign-in ended without finishing", error);
          throw error;
        }),
      ),
      restart: fromPromise(async ({ input, signal }) => {
        const replacement = await startClaudeCodeSignIn({
          configDir: accountDir(signInTarget),
          executablePath: input.executablePath,
        }).catch((error: unknown) => {
          log.warn("Couldn't restart Claude sign-in", error);
          throw error;
        });
        // Canceled while it started: nothing is waiting on it.
        if (signal.aborted) {
          replacement.cancel();
        }
        return replacement;
      }),
    },
  }),
);
signIn.start();
/** The status as last announced, to announce only a change; none before the first. */
let announced: string | undefined;
signIn.subscribe({
  error: (error: unknown) => {
    log.warn("Claude sign-in stopped", error);
  },
  next: () => {
    announce();
  },
});

/** Where every account after the first keeps its folder. */
function moreAccountsDir() {
  return path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.claudeAccounts,
  );
}

/**
 * Where our copy of Claude Code keeps an account's Claude sign-in, as its
 * config folder: the workspace's folder on this computer, beside its other
 * keys. Apart from the person's own `~/.claude`, so signing in here never
 * changes which account their own Claude Code uses, and theirs never signs
 * this one out. Claude Code keeps each folder's sign-in apart, so each
 * account is a folder of its own.
 */
function accountDir(id: string) {
  return id === FIRST_ACCOUNT_ID
    ? path.join(workspaceMachineDir(), WORKSPACE_MACHINE_ENTRIES.claudeAccount)
    : path.join(moreAccountsDir(), id);
}

/** The account folders on disk, the first account's first, then by when each was added. */
async function accountFolderIds(): Promise<string[]> {
  const [first, more] = await Promise.all([
    stat(accountDir(FIRST_ACCOUNT_ID)).then(
      (found) => found.isDirectory(),
      () => false,
    ),
    readdir(moreAccountsDir(), { withFileTypes: true }).catch(() => []),
  ]);
  return [
    ...(first ? [FIRST_ACCOUNT_ID] : []),
    ...more
      .filter(
        (entry) =>
          entry.isDirectory() && entry.name.startsWith(`${FIRST_ACCOUNT_ID}-`),
      )
      .map((entry) => entry.name)
      // The suffix is the time it was added, so the names sort by it.
      .toSorted(),
  ];
}

/**
 * The id for a new account's folder: the first account's when it has none,
 * otherwise a new one named for now.
 */
function newAccountId() {
  const spare = [...readings].find(
    ([id, reading]) => !isAccount(reading) && !unreadable.has(id),
  );
  if (spare) {
    return spare[0];
  }
  return readings.has(FIRST_ACCOUNT_ID)
    ? `${FIRST_ACCOUNT_ID}-${Date.now().toString(36)}`
    : FIRST_ACCOUNT_ID;
}

/**
 * Whether a folder's reading is an account to show: one signed in, or one
 * signed out without the person asking. A folder whose sign-in never
 * finished is a spare the next new account reuses.
 */
function isAccount(reading: SignInReading) {
  return reading.kind !== "signed-out" || reading.expired === true;
}

/**
 * Each account's email, told apart from another of the same email by its
 * organization, or numbered when that is the same too.
 */
function labelFor(
  id: string,
  reading: SignInReading,
  all: [string, SignInReading][],
): string {
  if (reading.kind === "signed-out" && reading.label) {
    return reading.label;
  }
  const email = reading.kind === "signed-in" ? reading.email : undefined;
  if (!email) {
    return CLAUDE_ACCOUNT_PROVIDER_CONFIG.displayName;
  }
  const sameEmail = all.filter(
    ([, other]) => other.kind === "signed-in" && other.email === email,
  );
  if (sameEmail.length < 2) {
    return email;
  }
  const org = reading.kind === "signed-in" ? reading.orgName : undefined;
  const sameOrg = sameEmail.filter(
    ([, other]) => other.kind === "signed-in" && other.orgName === org,
  );
  if (org && sameOrg.length === 1) {
    return `${email} (${org})`;
  }
  const position = sameOrg.findIndex(([candidate]) => candidate === id);
  const base = org ? `${email} (${org})` : email;
  return position > 0 ? `${base} (${String(position + 1)})` : base;
}

function accounts(): ClaudeAccount[] {
  const listed = [...readings].filter(([, reading]) => isAccount(reading));
  return listed.map(([id, reading]) => ({
    ...reading,
    id,
    label: labelFor(id, reading, listed),
  }));
}

/** The first account signed in, which a caller naming none means. */
export function firstClaudeAccount(): ClaudeAccount | undefined {
  const all = accounts();
  return all.find((account) => account.kind === "signed-in") ?? all[0];
}

/** `ClaudeCodeReading.canInstall`, which takes no run of Claude Code to know, read from the SDK's files once. */
function canInstallHere() {
  isBuiltForHere ??= wantedRelease() !== undefined;
  return isBuiltForHere;
}

/** The status as one account, for callers that ask only whether Claude is connected. */
function summaryReading(): ClaudeCodeReading {
  const canInstall = canInstallHere();
  if (!executablePath) {
    return { canInstall, kind: "not-installed" };
  }
  const all = accounts();
  const shown =
    all.find((account) => account.kind === "signed-in") ??
    all.find((account) => account.kind === "not-a-plan") ??
    all[0];
  if (!shown) {
    return { canInstall, executablePath, kind: "signed-out" };
  }
  return {
    ...(readings.get(shown.id) ?? { kind: "signed-out" }),
    canInstall,
    executablePath,
  };
}

/** The CLI's last reading, with the install and sign-in under way now. */
export function claudeAccountStatus(): ClaudeAccountStatus {
  const snapshot = signIn.getSnapshot();
  const signingIn = finishing || !snapshot.matches("idle");
  return {
    ...summaryReading(),
    accounts: accounts(),
    finishing,
    install,
    signInLink: snapshot.context.signIn?.linkForAnotherDevice,
    signingIn,
    signingInTo: signingIn ? signInTarget : undefined,
  };
}

/**
 * A provider config for each account our copy of Claude Code is signed in
 * to a plan with. None holds a credential: Claude Code keeps each sign-in,
 * and we only drive it.
 */
export function claudeAccountProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const installed = executablePath;
  if (!installed) {
    return [];
  }
  const all = accounts();
  return all.flatMap((account) =>
    account.kind === "signed-in"
      ? [
          {
            ...CLAUDE_ACCOUNT_PROVIDER_CONFIG,
            apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
            cacheIdentifier: account.id,
            configDir: accountDir(account.id),
            displayName:
              all.length === 1
                ? CLAUDE_ACCOUNT_PROVIDER_CONFIG.displayName
                : account.label,
            executablePath: installed,
            id: AIProviderConfigIdSchema.parse(account.id),
          },
        ]
      : [],
  );
}

/** Ask our copy of Claude Code who is signed in, unless that was just done. */
export function refreshClaudeAccountStatus({
  force = false,
} = {}): Promise<ClaudeAccountStatus> {
  if (refreshing) {
    // A forced read follows something that just changed, which a read
    // already under way may have started before.
    return force
      ? refreshing.then(() => refreshClaudeAccountStatus({ force: true }))
      : refreshing;
  }
  if (!force && Date.now() - lastRefresh < REFRESH_INTERVAL_MS) {
    return Promise.resolve(claudeAccountStatus());
  }
  refreshing = readStatus()
    .then((next) => {
      lastRefresh = Date.now();
      executablePath = next.executablePath;
      // No copy installed (one being replaced after an update) says nothing
      // about the sign-ins, so the last readings stand.
      if (next.readings) {
        accountsRead = [...next.unreadable].every(
          (id) => accountsRead && readings.has(id),
        );
        readings = next.readings;
        unreadable = next.unreadable;
        noteSignedOut(
          CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
          accounts().flatMap((account) =>
            account.kind === "signed-out"
              ? [{ id: account.id, label: account.label }]
              : [],
          ),
        );
      } else {
        accountsRead ||= !next.hasAccounts;
      }
    })
    .catch((error: unknown) => {
      // A status Claude Code could not give (it timed out, or would not
      // start) says nothing about the sign-in, so the last one stands.
      log.warn("Couldn't read Claude Code's status", error);
      lastRefresh = Date.now();
    })
    .then(() => {
      announce();
      return claudeAccountStatus();
    })
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

/**
 * Settles once the first status read has, whatever it found. Until then no
 * Claude account has a provider config, which a model list would read as
 * signed out; after it, the status kept is current enough to list from.
 */
export function claudeAccountStatusKnown(): Promise<unknown> {
  return lastRefresh > 0 ? Promise.resolve() : refreshClaudeAccountStatus();
}

/**
 * Whether every account folder's sign-in has been read: false before the
 * first read, and while Claude Code is not installed or could not answer for
 * one never read, whose account then has no provider config though it may be
 * signed in.
 */
export function claudeAccountsRead(): boolean {
  return accountsRead;
}

/** The status and whether it was read, as compared to say it changed. */
function statusToAnnounce() {
  return JSON.stringify({ ...claudeAccountStatus(), accountsRead });
}

/** Tell the windows, the host and the model list the status changed, if it did. */
function announce() {
  const next = statusToAnnounce();
  if (next !== announced) {
    announced = next;
    publisher.publish("claude-account.updated", null);
    publisher.publish("provider-config.updated", null);
  }
}

/**
 * How much of an account's subscription is used (the first signed in when
 * `accountId` names none), or nothing while it is not signed in.
 */
export async function claudeAccountUsage(accountId?: string) {
  const id = accountId ?? firstClaudeAccount()?.id;
  if (
    !executablePath ||
    id === undefined ||
    readings.get(id)?.kind !== "signed-in"
  ) {
    return null;
  }
  return fetchClaudeAccountUsage({
    configDir: accountDir(id),
    executablePath,
  });
}

/**
 * Our copy of Claude Code and each account folder's sign-in. `readings` is
 * left out when no copy is installed, since that says nothing about them.
 */
async function readStatus(): Promise<{
  executablePath: string | undefined;
  /** Whether there is an account folder, whatever its sign-in. */
  hasAccounts: boolean;
  readings: Map<string, SignInReading> | undefined;
  unreadable: Set<string>;
}> {
  const installed = await installedCopy();
  const ids = await accountFolderIds();
  const read = installed
    ? await Promise.all(
        ids.map(async (id) => ({
          id,
          ...(await readAccount(installed, id)),
        })),
      )
    : undefined;
  return {
    executablePath: installed,
    hasAccounts: ids.length > 0,
    readings: read && new Map(read.map(({ id, reading }) => [id, reading])),
    unreadable: new Set(
      read?.filter(({ readable }) => !readable).map(({ id }) => id),
    ),
  };
}

/**
 * One account folder's sign-in. One that was signed in, or already noted as
 * signed out without the person asking, reads as expired until a sign-in or
 * the person's own sign-out (`lostClaudeSignIn`). A folder Claude Code
 * could not answer for keeps its last reading.
 */
async function readAccount(
  installed: string,
  id: string,
): Promise<{ readable: boolean; reading: SignInReading }> {
  const before = readings.get(id);
  let next: SignInReading;
  try {
    next = await readSignIn(installed, id);
  } catch (error) {
    log.warn("Couldn't read a Claude account's status", error);
    return { readable: false, reading: before ?? { kind: "signed-out" } };
  }
  const noted = signedOutAccounts().find((account) => account.id === id);
  const lost = lostClaudeSignIn({
    before: before ?? { kind: "signed-out" },
    next,
    noted: noted !== undefined,
    signingOut: signingOut === id,
  });
  if (!lost || next.kind !== "signed-out") {
    return { readable: true, reading: next };
  }
  const label =
    before?.kind === "signed-in"
      ? before.email
      : before?.kind === "signed-out"
        ? before.label
        : noted?.label;
  return {
    readable: true,
    reading: { ...next, expired: true, ...(label && { label }) },
  };
}

async function readSignIn(
  installed: string,
  id: string,
): Promise<SignInReading> {
  // Exits 1 when signed out, still printing the JSON.
  const parsed = AuthStatusSchema.parse(
    JSON.parse(await statusOutput(installed, id, ["auth", "status"])),
  );
  if (!parsed.loggedIn) {
    return { kind: "signed-out" };
  }
  if (parsed.authMethod !== "claude.ai") {
    return { authMethod: parsed.authMethod ?? "unknown", kind: "not-a-plan" };
  }
  // The JSON still says signed in for a sign-in that has run out, until a
  // request tries to renew it; the text status says "Expired".
  const text = await statusOutput(installed, id, ["auth", "status", "--text"]);
  if (/\bExpired\b/i.test(text)) {
    return { expired: true, kind: "signed-out" };
  }
  return {
    email: parsed.email ?? undefined,
    kind: "signed-in",
    orgId: parsed.orgId ?? undefined,
    orgName: parsed.orgName ?? undefined,
    plan: planName(text) ?? parsed.subscriptionType ?? undefined,
  };
}

/**
 * The plan as Claude names it, from the text status's
 * "Login method: Claude Ultra account". The JSON's `subscriptionType` keeps
 * Claude's internal names, `max` for both Max and Ultra.
 */
function planName(text: string) {
  return /^Login method: Claude (.+?) account$/m.exec(text)?.[1];
}

/**
 * What Claude Code prints for a status command in an account's folder. It
 * exits 1 when signed out, still printing the status, so only a timeout or a
 * failure to start is an error here.
 */
async function statusOutput(installed: string, id: string, args: string[]) {
  try {
    const { stdout } = await run(installed, args, {
      env: cliEnv(id),
      timeout: 20_000,
    });
    return stdout;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "number" &&
      "stdout" in error &&
      typeof error.stdout === "string"
    ) {
      return error.stdout;
    }
    throw error;
  }
}

/**
 * Sign in to Claude in the folder of account `id`: install our copy of
 * Claude Code if it is not in yet, then start its own sign-in and open
 * Anthropic's page in the browser. The page returns to Claude Code, which
 * stores the sign-in itself; this only notices it finish and brings the app
 * back to the front. Answers why the sign-in could not start, if it could
 * not.
 */
async function openClaudeSignIn(
  opensIn: PlanSignInOpensIn,
  id: string | undefined,
): Promise<{ error: string | undefined }> {
  let current = await refreshClaudeAccountStatus({ force: true });
  if (current.kind === "not-installed" && current.canInstall) {
    await installClaudeCode();
    current = claudeAccountStatus();
  }
  if (current.kind === "not-installed") {
    // The card already says why an install failed.
    return {
      error: current.canInstall
        ? undefined
        : "Claude Code isn’t available for this computer.",
    };
  }
  const installed = current.executablePath;
  try {
    signIn.send({ type: "cancel" });
    signInTarget = id ?? newAccountId();
    await mkdir(accountDir(signInTarget), { recursive: true });
    const started = await startClaudeCodeSignIn({
      configDir: accountDir(signInTarget),
      executablePath: installed,
    });
    signInOpensIn = opensIn;
    signIn.send({
      executablePath: installed,
      signIn: started,
      type: "started",
    });
    await openPlanSignInPage({
      opensIn,
      provider: "claude",
      url: started.url,
    });
    return { error: undefined };
  } catch (error) {
    log.warn("Couldn't start Claude sign-in", error);
    return {
      error:
        "Claude Code couldn’t start its sign-in. Try again, or restart Instrument if it keeps happening.",
    };
  }
}

/**
 * Sign in to Claude and wait for it to end: once the browser sign-in
 * finishes, is canceled or runs out, with the account read back from Claude
 * Code. `accountId` signs in to that account again, and `another` adds an
 * account; with neither, an account signed in already answers at once.
 * Answers why the sign-in could not start, if it could not, and the account
 * it ended on.
 */
export async function signInToClaude({
  accountId,
  another = false,
  opensIn = "external",
}: {
  accountId?: string;
  another?: boolean;
  opensIn?: PlanSignInOpensIn;
} = {}): Promise<{
  account: ClaudeAccount | undefined;
  error: string | undefined;
  status: ClaudeAccountStatus;
}> {
  const before = await refreshClaudeAccountStatus({ force: true });
  const ready = before.accounts.find((account) =>
    accountId === undefined
      ? !another && account.kind === "signed-in"
      : account.id === accountId && account.kind === "signed-in",
  );
  if (ready) {
    return { account: ready, error: undefined, status: before };
  }
  // Without an account named, one that needs signing in again is the one
  // meant, rather than a new one beside it.
  const { error } = await openClaudeSignIn(
    opensIn,
    accountId ?? (another ? undefined : before.accounts[0]?.id),
  );
  const status = claudeAccountStatus();
  if (error !== undefined || status.kind === "not-installed") {
    return {
      account: undefined,
      error:
        error ??
        (status.install?.state === "failed"
          ? `Claude Code didn’t install: ${status.install.failed}`
          : "Claude Code didn’t install."),
      status,
    };
  }
  const target = signInTarget;
  await waitFor(signIn, (snapshot) => snapshot.matches("idle"), {
    timeout: Infinity,
  });
  const after = await refreshClaudeAccountStatus({ force: true });
  const account = after.accounts.find((each) => each.id === target);
  if (account?.kind === "signed-in") {
    recordPersonAction({ did: "signed in", kind: "account", name: "Claude" });
  }
  return { account, error: undefined, status: after };
}

/**
 * Hand the waiting sign-in the code Anthropic's page showed on another
 * device. The code goes straight to Claude Code, which alone can exchange it,
 * and is never logged or kept. Answers why it was refused, if it was.
 */
export async function submitClaudeSignInCode(
  pasted: string,
): Promise<{ error: string | undefined }> {
  const snapshot = signIn.getSnapshot();
  const waiting = snapshot.matches("waiting")
    ? snapshot.context.signIn
    : undefined;
  if (!waiting) {
    return {
      error: "No sign-in is waiting. Press Continue with Claude again.",
    };
  }
  try {
    signIn.send({ type: "codePasted" });
    await waiting.submitCode(pasted);
    return { error: undefined };
  } catch (error) {
    if (error instanceof UnusableCodeError) {
      return { error: error.message };
    }
    // A refused code ends the process; answer once its replacement, and the
    // new link, are in.
    await waitFor(
      signIn,
      (next) => !next.matches("replacing") && next.context.signIn !== waiting,
      { timeout: REPLACE_WAIT_MS },
    ).catch(() => undefined);
    return {
      error:
        "Claude didn’t accept that code. Copy the sign-in link again for a new one, then paste the code it gives you.",
    };
  }
}

/**
 * Sign our copy of Claude Code out of account `id`, through Claude Code's own
 * sign-out, and forget the account with its folder. The person's own Claude
 * Code, which keeps its sign-in elsewhere, stays signed in. A sign-out
 * Claude Code refused keeps the folder, whose sign-in may still be there.
 */
export async function signOutOfClaude(id: string) {
  const installed = await installedCopy();
  signingOut = id;
  try {
    const signedOut =
      installed === undefined ||
      (await run(installed, ["auth", "logout"], {
        env: cliEnv(id),
        timeout: 15_000,
      }).then(
        () => true,
        (error: unknown) => {
          log.warn("Claude Code's sign-out failed", error);
          return false;
        },
      ));
    if (signedOut) {
      await rm(accountDir(id), { force: true, recursive: true }).catch(
        (error: unknown) => {
          log.warn("Couldn't remove a Claude account's folder", error);
        },
      );
    }
    return await refreshClaudeAccountStatus({ force: true });
  } finally {
    signingOut = undefined;
  }
}

/** Give up on a sign-in still waiting on the browser. */
export function cancelClaudeSignIn() {
  signIn.send({ type: "cancel" });
}

/**
 * Install our own copy of the Claude Code release this build drives, then
 * look again. Progress and failure ride on the status.
 */
let installing: Promise<void> | undefined;

function installClaudeCode(): Promise<void> {
  installing ??= runInstall().finally(() => {
    installing = undefined;
  });
  return installing;
}

/**
 * After an app update moved to a newer Claude Code, install it in the
 * background for anyone who has signed in, rather than waiting for them to
 * find the account disconnected.
 */
export async function keepClaudeCodeCurrent() {
  const signedInBefore = (await accountFolderIds()).length > 0;
  if (signedInBefore && wantedRelease() && !(await currentCopy())) {
    await installClaudeCode();
  }
}

async function runInstall() {
  const publish = (next: ClaudeCodeInstall | undefined) => {
    install = next;
    // Progress is the windows' alone; the model list has nothing new in it.
    announced = JSON.stringify(claudeAccountStatus());
    publisher.publish("claude-account.updated", null);
  };
  publish({ received: 0, state: "downloading", total: 0 });
  const installed = await downloadClaudeCode(({ received, total }) => {
    publish({ received, state: "downloading", total });
  });
  if (installed.ok) {
    publish(undefined);
  } else {
    log.warn("Couldn't install Claude Code", installed.error);
    publish({ failed: installed.error.message, state: "failed" });
  }
  await refreshClaudeAccountStatus({ force: true });
}

/** The environment our copy runs in for an account's status checks, as for every request. */
function cliEnv(id: string) {
  return claudeCodeEnvironment(accountDir(id));
}
