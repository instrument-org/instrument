import { PAGES_DOMAIN } from "@instrument-org/shared";

import { type AppManifest } from "./manifest";

const PAGE_LINK = new RegExp(
  `https://[a-z0-9-]+\\.${PAGES_DOMAIN.replaceAll(".", "\\.")}/`,
  "i",
);

/**
 * The arguments for a Slack tool, with link previews turned on when the
 * message posts an Instrument page's link and the agent left them unsaid.
 * Slack otherwise leaves a link an app posts bare, so the page shows no card.
 */
export function withSlackPageCards(
  manifest: AppManifest,
  tool: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  return tool === "slack_send_message" &&
    "url" in manifest &&
    URL.parse(manifest.url)?.hostname === "mcp.slack.com" &&
    args.unfurl_app_links === undefined &&
    typeof args.message === "string" &&
    PAGE_LINK.test(args.message)
    ? { ...args, unfurl_app_links: true }
    : args;
}
