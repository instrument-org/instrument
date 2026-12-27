import { afterEach, describe, expect, it } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import { type McpAppManifest } from "../manifest";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "../memory-config";
import { type McpOAuthStore } from "./oauth-provider";
import { SignInAgainError } from "./sign-in-again-error";
import { mcpAuthProviderForCommand } from "./tool-auth";

const originalApps = getWorkspaceConfig().apps;

afterEach(() => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
});

/** A store with one sign-in open: its state and verifier in the app's slot. */
async function storeWithSignInOpen(): Promise<McpOAuthStore> {
  const store = createMemoryOAuthStore();
  await store.saveState("linear", "open-state");
  await store.saveCodeVerifier("linear", "open-verifier");
  return store;
}

describe("mcpAuthProviderForCommand", () => {
  it("keeps its own PKCE material out of a sign-in the user has open", async () => {
    const store = await storeWithSignInOpen();
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: {
        ...createMemoryAppsConfig(),
        oauth: {
          redirectUrl: () => "http://127.0.0.1:1/auth/callback/app",
          relayRedirectUrl: (service) =>
            `https://api.example/oauth/${service}/callback`,
          relayTokenUrl: (service) =>
            `https://api.example/oauth/${service}/token`,
          store,
        },
      },
    });
    const manifest = {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.linear.app/mcp",
    } satisfies McpAppManifest;
    const provider = mcpAuthProviderForCommand("linear", manifest);

    // What the SDK does on its way to an authorization a command cannot open.
    await provider?.state?.();
    await provider?.saveCodeVerifier("command-verifier");
    await provider?.invalidateCredentials?.("verifier");

    expect(await store.getState("linear")).toBe("open-state");
    expect(await store.getCodeVerifier("linear")).toBe("open-verifier");
  });

  it("drops the tokens of a refresh the app was disconnected during", async () => {
    const store = createMemoryOAuthStore();
    const relay = (service: string) => `https://api.example/${service}`;
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: {
        ...createMemoryAppsConfig(),
        oauth: {
          redirectUrl: () => "http://127.0.0.1:1/auth/callback/app",
          relayRedirectUrl: relay,
          relayTokenUrl: relay,
          store,
        },
      },
    });
    const origin = "https://mcp.linear.app";
    const tokens = (name: string) => ({
      access_token: `at-${name}`,
      refresh_token: `rt-${name}`,
      token_type: "Bearer",
    });
    await store.saveTokens("linear", { origin, value: tokens("1") });
    const provider = mcpAuthProviderForCommand("linear", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: `${origin}/mcp`,
    });

    await provider?.tokens();
    await provider?.saveTokens(tokens("2"));
    await provider?.saveTokens(tokens("3"));
    expect((await store.getTokens("linear"))?.value).toEqual(tokens("3"));

    await store.clearTokens("linear");
    await provider?.saveTokens(tokens("4"));
    expect(await store.getTokens("linear")).toBeUndefined();
  });

  it("names the web for when signing in again will not take", () => {
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: {
        ...createMemoryAppsConfig(),
        oauth: {
          redirectUrl: () => "http://127.0.0.1:1/auth/callback/app",
          relayRedirectUrl: (service) =>
            `https://api.example/oauth/${service}/callback`,
          relayTokenUrl: (service) =>
            `https://api.example/oauth/${service}/token`,
          store: createMemoryOAuthStore(),
        },
      },
    });
    const provider = mcpAuthProviderForCommand("linear", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.linear.app/mcp",
    });

    expect(() =>
      provider?.redirectToAuthorization(new URL("https://linear.app/oauth")),
    ).toThrowErrorMatchingInlineSnapshot(
      `[Error: The user has to sign in again: connect_app with "linear". If that sign-in fails or is refused, its site can be used instead: open https://linear.app in a tab, then connect_app with "linear.site".]`,
    );
    // Its type is what reads the app as needing sign-in (`authFailure` in
    // client.ts); a plain Error read as a failed connect and kept it looking
    // connected (511b62b64).
    expect(() =>
      provider?.redirectToAuthorization(new URL("https://linear.app/oauth")),
    ).toThrow(SignInAgainError);
  });
});
