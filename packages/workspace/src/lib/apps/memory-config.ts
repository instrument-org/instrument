import { type OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

import { type WorkspaceAppsConfig } from "../../types";
import { type AppConnection } from "./connection";
import { type McpOAuthStore } from "./mcp/oauth-provider";
import { type StoredAppKey } from "./origin-bound";

/**
 * Apps kept in memory: what a headless context (tests, the sandbox script,
 * the evals) gets instead of the desktop app's encrypted stores. Credentials
 * and connections last for the process; there is no sign-in.
 */
export function createMemoryAppsConfig({
  credentials = {},
}: {
  credentials?: Record<string, StoredAppKey | StoredAppKey[]>;
} = {}): WorkspaceAppsConfig {
  const keys = new Map(
    Object.entries(credentials).map(([slug, stored]) => [
      slug,
      [stored].flat(),
    ]),
  );
  const connections = new Map<string, AppConnection>();
  return {
    connections: {
      change: (slug, change) => {
        const next = change(connections.get(slug));
        if (next !== undefined) {
          connections.set(slug, next);
        }
        return Promise.resolve(next);
      },
      get: (slug) => Promise.resolve(connections.get(slug)),
      list: () => Promise.resolve(Object.fromEntries(connections)),
      remove: (slug) => {
        connections.delete(slug);
        return Promise.resolve();
      },
    },
    forget: (slug) => {
      keys.delete(slug);
      connections.delete(slug);
      return Promise.resolve();
    },
    getCredentials: (slug) => Promise.resolve(keys.get(slug) ?? []),
    saveCredentials: (slug, change) => {
      const stored = keys.get(slug) ?? [];
      const saved = change(stored);
      const labels = new Set(saved.map(({ label }) => label));
      const others = stored.filter(({ label }) => !labels.has(label));
      keys.set(slug, [...others, ...saved]);
      return Promise.resolve();
    },
    storedFor: () =>
      Promise.resolve([...new Set([...keys.keys(), ...connections.keys()])]),
  };
}

/** Apps' sign-ins with OAuth kept in memory, for a context that signs in to a server of its own. */
export function createMemoryOAuthStore(): McpOAuthStore {
  type Stored<Name extends "getClientInformation" | "getTokens"> = NonNullable<
    Awaited<ReturnType<McpOAuthStore[Name]>>
  >;
  const clients = new Map<string, Stored<"getClientInformation">>();
  const tokens = new Map<string, Stored<"getTokens">>();
  const isKept = (slug: string, { access_token, refresh_token }: OAuthTokens) =>
    tokens.get(slug)?.value.access_token === access_token &&
    tokens.get(slug)?.value.refresh_token === refresh_token;
  const deleteFrom = (
    slug: string,
    from: Map<string, unknown>,
    isStill: () => boolean = () => true,
  ) => {
    if (isStill()) {
      from.delete(slug);
    }
    return Promise.resolve();
  };
  const setIn = <T>(
    into: Map<string, T>,
    slug: string,
    value: T,
    isStill: () => boolean = () => true,
  ) => {
    if (isStill()) {
      into.set(slug, value);
    }
    return Promise.resolve();
  };
  return {
    clearClientInformation: (slug, isStill) =>
      deleteFrom(slug, clients, isStill),
    clearTokens: (slug, refused) =>
      refused === undefined || isKept(slug, refused)
        ? deleteFrom(slug, tokens)
        : Promise.resolve(),
    getClientInformation: (slug) => Promise.resolve(clients.get(slug)),
    getTokens: (slug) => Promise.resolve(tokens.get(slug)),
    requireSavable: () => Promise.resolve(),
    saveClientInformation: (slug, info, isStill) =>
      setIn(clients, slug, info, isStill),
    saveRefreshedTokens: (slug, refreshed, spent) => {
      if (!isKept(slug, spent)) {
        return Promise.resolve(false);
      }
      tokens.set(slug, refreshed);
      return Promise.resolve(true);
    },
    saveTokens: (slug, saved, isStill) => setIn(tokens, slug, saved, isStill),
  };
}
