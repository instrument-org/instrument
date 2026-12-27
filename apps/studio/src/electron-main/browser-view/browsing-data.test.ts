import { describe, expect, it, vi } from "vitest";

import { cookieSitesOf, deleteSiteData } from "./browsing-data";

vi.mock("@instrument-org/workspace/electron", () => ({
  getBrowserSessionDir: vi.fn(),
}));
vi.mock("./guest-session", () => ({
  configureGuestSession: () => ({
    clearStorageData: () => Promise.resolve(),
    cookies: {
      flushStore: () => Promise.resolve(),
      get: () => Promise.resolve([]),
    },
  }),
}));
const forgetSitePictures = vi.hoisted(() => vi.fn());
vi.mock("@/electron-main/windows/tab-pictures", () => ({
  clearPictures: vi.fn(),
  forgetSitePictures,
}));
vi.mock("./session-cookies", () => ({
  forgetSessionCookies: vi.fn(),
  rewriteSessionCookies: vi.fn(),
}));

describe("cookieSitesOf", () => {
  it("names each site once by its registrable domain, most cookies first", () => {
    expect(
      cookieSitesOf(
        [
          ".google.com",
          "accounts.google.com",
          "www.google.com",
          "github.com",
          ".github.com",
          "news.bbc.co.uk",
          "someone.github.io",
          "localhost",
          "",
        ].map((domain) => ({ domain })),
      ),
    ).toMatchInlineSnapshot(`
      [
        "google.com",
        "github.com",
        "bbc.co.uk",
        "localhost",
        "someone.github.io",
      ]
    `);
  });
});

describe("deleteSiteData", () => {
  it("deletes the pictures of the whole site, not only the page's host", async () => {
    await deleteSiteData("https://accounts.bank.example/sign-in");
    expect(forgetSitePictures).toHaveBeenCalledWith("bank.example");
  });
});
