import { describe, expect, it } from "vitest";

import { type AppManifest } from "./manifest";
import { withSlackPageCards } from "./slack-page-cards";

const app = (url: string): AppManifest => ({
  auth: { kind: "oauth" },
  type: "mcp",
  url,
});
const slack = app("https://mcp.slack.com/mcp");
const message = "The plan: https://abc123.instrument.page/token-plan/";

describe("withSlackPageCards", () => {
  it("turns on link previews for a posted page link", () => {
    expect(
      withSlackPageCards(slack, "slack_send_message", { message }),
    ).toEqual({ message, unfurl_app_links: true });
  });

  it("keeps the agent's own choice", () => {
    const args = { message, unfurl_app_links: false };
    expect(withSlackPageCards(slack, "slack_send_message", args)).toBe(args);
  });

  it.each([
    ["another link", slack, "slack_send_message", "https://example.com/"],
    ["another tool", slack, "slack_schedule_message", message],
    [
      "another app",
      app("https://mcp.example.com/mcp"),
      "slack_send_message",
      message,
    ],
  ])("leaves %s alone", (_, manifest, tool, text) => {
    const args = { message: text };
    expect(withSlackPageCards(manifest, tool, args)).toBe(args);
  });
});
