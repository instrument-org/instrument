import {
  type OAuthClientInformationFull,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

import { appChanged } from "../../src/lib/apps/changed";
import { type SignInCookieSite } from "../../src/schemas/session/message-data-part";
import {
  recordConnection,
  recordHostsAnswered,
  type SignInEnd,
} from "../../src/lib/apps/connection";
import { type McpOAuthStore } from "../../src/lib/apps/mcp/oauth-provider";
import { loadApp } from "../../src/lib/apps/store";
import { runAppTest } from "../../src/lib/apps/test-app";
import { getWorkspaceConfig } from "../../src/lib/workspace-config";
import {
  credentialOrigin,
  type OriginBound,
  type StoredAppKey,
} from "../../src/lib/apps/origin-bound";
import { type WorkspaceAppsConfig } from "../../src/types";
import {
  otherKeyHosts,
  sentAppKeys,
} from "../../src/lib/apps/credential-origin";
import { appKeySlots } from "../../src/lib/apps/keys";
import { SIGNED_IN_TOKEN } from "./connected-app";
import { STAND_IN_KEY } from "./ways-stand-in";

/**
 * Sign-ins for a run that shows the card and has nobody to finish it: the
 * agent's `connect_app` puts a sign-in card up as it would in the app, and
 * `endSignIn` then plays the outcome the app's callback would record. The
 * store keeps what the card's start would write, in memory, for the process.
 */
export function cardOnlySignIns(): NonNullable<WorkspaceAppsConfig["oauth"]> {
  return {
    redirectUrl: () => "http://127.0.0.1:1/auth/callback/app",
    relayRedirectUrl: (service) =>
      `https://api.example/oauth/${service}/callback`,
    relayTokenUrl: (service) => `https://api.example/oauth/${service}/token`,
    store: memoryOAuthStore(),
  };
}

/** How a sign-in card a case puts up ends, as the app records it. */
export interface SignInOutcome {
  /** What the service or the app said, as the callback would record it. */
  detail: string;
  /** How it ended; absent for a sign-in that failed outright. */
  ended?: SignInEnd;
}

/**
 * Ends an app's sign-in the way the app's callback, its Cancel, or a lapsed
 * flow does: the connection is recorded as failed, and the chats waiting on
 * it are woken through the real app-event path.
 */
export async function endSignIn(
  slug: string,
  { detail, ended }: SignInOutcome,
): Promise<void> {
  await recordConnection(slug, {
    ...(ended ? { ended } : {}),
    error: detail,
    status: "failed",
  });
  await appChanged(slug, {
    detail,
    ...(ended ? { ended } : {}),
    event: "failed",
  });
}

/**
 * Answers a card's row asking for an app's saved key to go to further
 * addresses the way the user does in the app: Allow keeps them beside the
 * key, and Skip leaves the app as it was.
 */
export async function answerAddresses(
  slug: string,
  hosts: string[],
  answer: "connected" | "declined",
  { saveKeys }: { saveKeys: (slug: string, keys: StoredAppKey[]) => void },
): Promise<void> {
  if (answer === "connected") {
    const loaded = await loadApp(slug);
    if (loaded.isErr()) {
      throw new Error(`${slug}: ${loaded.error.message}`);
    }
    const sent = await sentAppKeys(slug, loaded.value.manifest);
    saveKeys(
      slug,
      sent.map((key) => ({ ...key, hosts: [...(key.hosts ?? []), ...hosts] })),
    );
  }
  await recordHostsAnswered(
    slug,
    hosts,
    answer === "connected" ? "allowed" : "declined",
  );
  await appChanged(slug, { event: answer, hosts });
}

/**
 * Answers an app's sign-in card the way the user does in the app: a sign-in
 * that connected as `account`, or as nobody the sign-in learned, as an MCP
 * server's usually does, or Skip. The connection is recorded and the chats
 * waiting on it hear it through the real app-event path.
 */
export async function answerSignIn(
  slug: string,
  answer: "connected" | "declined",
  {
    account,
    cookieSites,
    saveKeys,
  }: {
    account?: string;
    /** The other sites that set cookies while the user signed in. */
    cookieSites?: SignInCookieSite[];
    /** Keeps the key the user pastes, for an app that takes one. */
    saveKeys?: (slug: string, keys: StoredAppKey[]) => void;
  } = {},
): Promise<void> {
  if (answer === "declined") {
    await recordConnection(slug, { status: "declined" });
    await appChanged(slug, { event: "declined" });
    return;
  }
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    throw new Error(`${slug}: ${loaded.error.message}`);
  }
  // A real sign-in leaves tokens behind, which `app test` looks for; the
  // stand-in servers take any.
  const { manifest } = loaded.value;
  if (manifest.type === "mcp" && manifest.auth.kind === "oauth") {
    await getWorkspaceConfig().apps.oauth?.store.saveTokens(slug, {
      origin: credentialOrigin(manifest),
      value: { access_token: SIGNED_IN_TOKEN, token_type: "Bearer" },
    });
  }
  // The key the user pastes goes through the app's own test, as the card's
  // Save does.
  if (saveKeys && appKeySlots(manifest).length > 0) {
    saveKeys(slug, [
      {
        hosts: await otherKeyHosts(slug, manifest),
        origin: credentialOrigin(manifest),
        value: STAND_IN_KEY,
      },
    ]);
    const report = await runAppTest({
      signal: AbortSignal.timeout(30_000),
      slug,
    });
    await appChanged(slug, {
      detail: report.passed
        ? "the key was tested and works"
        : report.checks.find((check) => check.status === "fail")?.detail,
      event: report.passed ? "connected" : "failed",
    });
    return;
  }
  // A command line's card gives leave to use the sign-in the command has,
  // which the app then reads from the command itself.
  if (manifest.type === "cli") {
    await recordConnection(slug, {
      approvedManifestHash: loaded.value.manifestHash,
      status: "needs-approval",
    });
    const report = await runAppTest({
      signal: AbortSignal.timeout(30_000),
      slug,
    });
    await appChanged(slug, { event: report.passed ? "connected" : "failed" });
    return;
  }
  await recordConnection(slug, {
    ...(account === undefined ? {} : { account }),
    ...(cookieSites === undefined ? {} : { signInCookieSites: cookieSites }),
    connectedAt: Date.now(),
    manifestHash: loaded.value.manifestHash,
    status: "connected",
  });
  await appChanged(slug, { event: "connected" });
}

function memoryOAuthStore(): McpOAuthStore {
  const clients = new Map<string, OriginBound<OAuthClientInformationFull>>();
  const tokens = new Map<string, OriginBound<OAuthTokens>>();
  const states = new Map<string, string>();
  const verifiers = new Map<string, string>();
  const done = () => Promise.resolve();
  return {
    clearClientInformation: (slug) => {
      clients.delete(slug);
      return done();
    },
    clearTokens: (slug) => {
      tokens.delete(slug);
      return done();
    },
    clearTransient: (slug) => {
      states.delete(slug);
      verifiers.delete(slug);
      return done();
    },
    getClientInformation: (slug) => Promise.resolve(clients.get(slug)),
    getCodeVerifier: (slug) => Promise.resolve(verifiers.get(slug)),
    getState: (slug) => Promise.resolve(states.get(slug)),
    getTokens: (slug) => Promise.resolve(tokens.get(slug)),
    saveClientInformation: (slug, info) => {
      clients.set(slug, info);
      return done();
    },
    saveCodeVerifier: (slug, verifier) => {
      verifiers.set(slug, verifier);
      return done();
    },
    saveState: (slug, state) => {
      states.set(slug, state);
      return done();
    },
    saveTokens: (slug, saved) => {
      tokens.set(slug, saved);
      return done();
    },
  };
}
