import { type WorkspaceAppsConfig } from "../../../types";
import { afterEach, describe, expect, it } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "../memory-config";
import { SignInAgainError } from "./sign-in-again-error";
import { memoryOAuth } from "../../../test/helpers/memory-sign-in-pages";
import { mcpAuthProviderForCommand } from "./tool-auth";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

afterEach(() => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
});

describe("mcpAuthProviderForCommand", () => {
  it("drops the tokens of a refresh the app was disconnected during", async () => {
    const store = createMemoryOAuthStore();
    apps = {
      ...createMemoryAppsConfig(),
      oauth: memoryOAuth(undefined, store),
    };
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps,
    });
    const origin = "https://mcp.linear.app";
    const tokens = (name: string) => ({
      access_token: `at-${name}`,
      refresh_token: `rt-${name}`,
      token_type: "Bearer",
    });
    await store.saveTokens("linear", { origin, value: tokens("1") });
    const provider = mcpAuthProviderForCommand(apps, "linear", {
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
    apps = {
      ...createMemoryAppsConfig(),
      oauth: memoryOAuth(),
    };
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps,
    });
    const provider = mcpAuthProviderForCommand(apps, "linear", {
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
