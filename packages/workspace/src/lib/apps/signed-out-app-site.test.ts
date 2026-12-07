import { describe, expect, it } from "vitest";

import { type AppConnection } from "./connection";
import { AppSlugSchema } from "./manifest";
import { signedOutAppAt } from "./signed-out-app-site";
import { type AppInfo } from "./store";

const slack: AppInfo = {
  manifest: {
    auth: { kind: "oauth" },
    type: "mcp",
    url: "https://mcp.slack.com/mcp",
  },
  manifestHash: "h",
  name: "Slack",
  slug: AppSlugSchema.parse("slack"),
};

const slackOnWeb: AppInfo = {
  manifest: { type: "web", url: "https://app.slack.com" },
  manifestHash: "h",
  name: "Slack",
  slug: AppSlugSchema.parse("slack-web"),
};

function standing(
  status: AppConnection["status"],
): Record<string, AppConnection> {
  return {
    slack: { manifestHash: "h", status, updatedAt: 0 },
    "slack-web": { manifestHash: "h", status, updatedAt: 0 },
  };
}

describe("signedOutAppAt", () => {
  it("finds an app needing a sign-in on any host of its site", () => {
    expect(
      signedOutAppAt(
        "finalpoint.slack.com",
        [slackOnWeb, slack],
        standing("needs-sign-in"),
      )?.slug,
    ).toBe("slack");
  });

  it("finds none for a connected app", () => {
    expect(
      signedOutAppAt("finalpoint.slack.com", [slack], standing("connected")),
    ).toBeUndefined();
  });

  it("finds none for a web app, whose sign-in is the page's", () => {
    expect(
      signedOutAppAt(
        "finalpoint.slack.com",
        [slackOnWeb],
        standing("needs-sign-in"),
      ),
    ).toBeUndefined();
  });

  it("finds none on another site", () => {
    expect(
      signedOutAppAt("example.com", [slack], standing("needs-sign-in")),
    ).toBeUndefined();
  });
});
