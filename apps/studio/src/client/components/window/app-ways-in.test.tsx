import { siteSignInHome } from "@/client/components/window/app-ways-in";
import { describe, expect, it } from "vitest";

type App = Parameters<typeof siteSignInHome>[0];

const server = {
  home: "https://linear.app",
  slug: "linear",
  status: "connected",
  type: "mcp",
} as App; // The fields the row reads; the rest of a listed app doesn't matter here.

describe("siteSignInHome", () => {
  it.each([
    ["never checked", undefined, "https://linear.app"],
    ["seen signed out", "signed-out", "https://linear.app"],
    ["seen signed in", "signed-in", undefined],
  ] as const)("a server app's site %s", (_, state, expected) => {
    const app = {
      ...server,
      connection: {
        status: "connected",
        updatedAt: 0,
        ...(state === undefined ? {} : { site: { at: 0, by: "chat", state } }),
      },
    } as App;
    expect(siteSignInHome(app)).toBe(expected);
  });

  it("offers nothing for a web app, whose site is its connection", () => {
    expect(siteSignInHome({ ...server, type: "web" } as App)).toBeUndefined();
  });
});
