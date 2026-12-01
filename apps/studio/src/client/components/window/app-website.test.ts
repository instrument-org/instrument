import { describe, expect, it } from "vitest";

import { websiteOfApp, websiteOfService } from "./app-website";

const NO_PLAN = { chatgpt: false, claude: false, grok: false };
const CHATGPT_PLAN = { ...NO_PLAN, chatgpt: true };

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
      NO_PLAN,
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
      NO_PLAN,
      "https://www.figma.com/files",
    ],
    [
      "a server the directory does not know opens its page",
      {
        home: "https://example.dev",
        slug: "example",
        status: "connected",
        type: "mcp",
      },
      NO_PLAN,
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
      NO_PLAN,
      undefined,
    ],
    [
      "an AI not connected opens its page while its plan is not",
      {
        home: "https://chatgpt.com",
        service: "chatgpt",
        slug: "chatgpt",
        status: "needs-sign-in",
        type: "web",
      },
      NO_PLAN,
      undefined,
    ],
    [
      "an AI not connected opens its site once its plan is",
      {
        home: "https://chatgpt.com",
        service: "chatgpt",
        slug: "chatgpt",
        status: "needs-sign-in",
        type: "web",
      },
      CHATGPT_PLAN,
      "https://chatgpt.com",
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
      NO_PLAN,
      "https://chatgpt.com",
    ],
  ] as const)("%s", (_, app, plans, website) => {
    expect(websiteOfApp(app, plans)).toBe(website);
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
      NO_PLAN,
      "https://www.figma.com/files",
    ],
    [
      "its front page where it names no web app",
      { domain: "costco.com", slug: "costco" },
      NO_PLAN,
      "https://costco.com",
    ],
    [
      "none for one of the Mac's own apps",
      {
        domain: "apple.com",
        family: "apple",
        interfaces: [{ format: "mac-app", name: "Notes" }],
        slug: "apple-notes",
      },
      NO_PLAN,
      undefined,
    ],
    [
      "none for an AI whose plan is not connected",
      { domain: "claude.ai", slug: "claude" },
      CHATGPT_PLAN,
      undefined,
    ],
    [
      "none for an AI while the plans have not answered",
      { domain: "chatgpt.com", slug: "chatgpt" },
      undefined,
      undefined,
    ],
    [
      "an AI's site once its plan is connected",
      { domain: "chatgpt.com", slug: "chatgpt" },
      CHATGPT_PLAN,
      "https://chatgpt.com",
    ],
  ] as const)("%s", (_, entry, plans, website) => {
    expect(
      websiteOfService(
        {
          ...entry,
          interfaces: "interfaces" in entry ? [...entry.interfaces] : [],
        },
        plans,
      ),
    ).toBe(website);
  });
});
