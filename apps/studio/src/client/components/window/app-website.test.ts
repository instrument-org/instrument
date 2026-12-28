import { listedApp } from "@/tests/listed-app";
import { describe, expect, it } from "vitest";

import { isUsableOnSite, websiteOfApp, websiteOfService } from "./app-website";

describe("websiteOfApp", () => {
  it.each([
    [
      "a web app opens its site",
      {
        home: "https://www.costco.com",
        slug: "costco",
        status: "needs-sign-in",
        type: "web",
      },
      "https://www.costco.com",
    ],
    [
      "a server the directory lists opens the service's web app",
      {
        home: "https://www.figma.com/files",
        service: "figma",
        slug: "figma",
        status: "connected",
        type: "mcp",
      },
      "https://www.figma.com/files",
    ],
    [
      "a server the directory lists opens its page while it waits on a sign-in",
      {
        home: "https://www.notion.so",
        service: "notion",
        slug: "notion",
        status: "untested",
        type: "mcp",
      },
      undefined,
    ],
    [
      "a web app opens its page once its sign-in lapsed",
      {
        connection: { connectedAt: 1, status: "needs-sign-in", updatedAt: 2 },
        home: "https://www.costco.com",
        slug: "costco",
        status: "needs-sign-in",
        type: "web",
      },
      undefined,
    ],
    [
      "a server the directory does not know opens its page",
      {
        home: "https://example.dev",
        slug: "example",
        status: "connected",
        type: "mcp",
      },
      undefined,
    ],
    [
      "one of the Mac's own apps opens its page",
      {
        service: "apple-notes",
        slug: "apple-notes",
        status: "connected",
        type: "mcp-local",
      },
      undefined,
    ],
    [
      "an AI whose website is not connected opens its page",
      {
        home: "https://chatgpt.com",
        service: "chatgpt",
        slug: "chatgpt",
        status: "needs-sign-in",
        type: "web",
      },
      undefined,
    ],
    [
      "an AI connected opens its site",
      {
        home: "https://chatgpt.com",
        service: "chatgpt",
        slug: "chatgpt",
        status: "connected",
        type: "web",
      },
      "https://chatgpt.com",
    ],
  ] as const)("%s", (_, app, website) => {
    expect(websiteOfApp(listedApp(app))).toBe(website);
  });
});

describe("websiteOfService", () => {
  it.each([
    [
      "its web app",
      {
        domain: "figma.com",
        home: "https://www.figma.com/files",
        slug: "figma",
      },
      "https://www.figma.com/files",
    ],
    [
      "none where it names no web app",
      { domain: "enpass.io", slug: "enpass" },
      undefined,
    ],
    [
      "none for one of the Mac's own apps",
      {
        domain: "apple.com",
        family: "apple",
        interfaces: [{ format: "mac-app", name: "Notes" }],
        slug: "apple-notes",
      },
      undefined,
    ],
    [
      "none for an AI, whose plan alone leaves its site signed out",
      { domain: "claude.ai", slug: "claude" },
      undefined,
    ],
  ] as const)("%s", (_, entry, website) => {
    expect(
      websiteOfService({
        ...entry,
        interfaces: "interfaces" in entry ? [...entry.interfaces] : [],
      }),
    ).toBe(website);
  });
});

describe("isUsableOnSite", () => {
  const seen = { at: 2, by: "chat", state: "signed-in" } as const;
  it.each([
    [
      "a lapsed sign-in whose site loaded signed in",
      "mcp",
      { connectedAt: 1, site: seen },
      true,
    ],
    ["a sign-in never made", "mcp", { site: seen }, false],
    [
      "a lapsed sign-in whose site loaded signed out",
      "mcp",
      { connectedAt: 1, site: { ...seen, state: "signed-out" } },
      false,
    ],
    [
      "a lapsed sign-in with the site never looked at",
      "mcp",
      { connectedAt: 1 },
      false,
    ],
    [
      "a web app, whose site is the connection",
      "web",
      { connectedAt: 1, site: seen },
      false,
    ],
  ] as const)("%s: %s", (_, type, connection, expected) => {
    expect(
      isUsableOnSite({
        connectedHere: false,
        connection: { ...connection, status: "needs-sign-in", updatedAt: 3 },
        status: "needs-sign-in",
        type,
      }),
    ).toBe(expected);
  });
});
