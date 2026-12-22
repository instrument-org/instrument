import { describe, expect, it, vi } from "vitest";

import { setAuthServerPort } from "@/electron-main/auth/state";

import { credentialsState } from "./credentials";

vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
// What the apps' config reaches beyond its addresses: the browser, the
// workspace and the stores, none of which the addresses read.
vi.mock("@/electron-main/browser-view/history-intents", () => ({}));
vi.mock("@/electron-main/lib/app-connection", () => ({}));
vi.mock("@/electron-main/lib/workspace-host-client", () => ({}));
vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => "https://api.example",
}));

describe("main's state of the apps' sign-in addresses, as the host reads it", () => {
  it("pushes the address a sign-in comes back to once the callback server binds a port", () => {
    const pushed: unknown[] = [];
    const stop = credentialsState.changes((changed) => pushed.push(changed));

    setAuthServerPort(49311);
    setAuthServerPort(49311);
    stop();
    setAuthServerPort(49312);

    const oauth = {
      redirectUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:49311\//),
      relayRedirectUrl: "https://api.example/oauth/{service}/callback",
      relayTokenUrl: "https://api.example/oauth/{service}/token",
    };
    expect(pushed).toEqual([{ credentials: { oauth } }]);
    expect(credentialsState.full()).toEqual({
      credentials: {
        oauth: {
          ...oauth,
          redirectUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:49312\//),
        },
      },
    });
  });
});
