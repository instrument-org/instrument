import { type PlatformRefusal } from "@instrument-org/ai-gateway/electron";

import { getToken } from "../platform-api/utils";
import { type AgentReader } from "./follow-agent";
import { noteHostedRefusal } from "./hosted-features";

let last:
  | { refusal: PlatformRefusal; token: null | string | undefined }
  | undefined;

/**
 * The most recent hosted request our platform refused, from a chat turn's
 * proxied request or its search, or the billing debug page's own. In memory only: it
 * answers "what did the platform last say no with", not a history.
 */
export function recordPlatformRefusal(refusal: PlatformRefusal) {
  last = { refusal, token: getToken() };
  noteHostedRefusal(refusal);
}

/** The last refusal, while the account it was made for is still signed in. */
export function lastPlatformRefusal() {
  return last && last.token === getToken() ? last.refusal : undefined;
}

/** Takes each refusal of a chat's turn or search as the workspace says so. */
export const platformRefusalsReader: AgentReader = {
  news: (news) => {
    if (news.type === "requestRefused") {
      recordPlatformRefusal(news.refusal);
    }
  },
  what: "the platform's refusals",
};
