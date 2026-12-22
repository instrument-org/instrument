import { type HumanCheckReason } from "@instrument-org/workspace/workspace-host-protocol";
import { type OnHeadersReceivedListenerDetails } from "electron";
import { describe, expect, it } from "vitest";

import { responseHumanCheck } from "./human-check";

describe("responseHumanCheck", () => {
  it.each([
    [
      "a Cloudflare challenge",
      "mainFrame",
      403,
      { "cf-mitigated": ["challenge"] },
      "challenge",
    ],
    [
      "the header under another spelling",
      "mainFrame",
      403,
      { "CF-Mitigated": ["Challenge"] },
      "challenge",
    ],
    ["a 429", "mainFrame", 429, {}, "rate-limit"],
    ["a plain 403", "mainFrame", 403, {}, undefined],
    ["a page that loaded", "mainFrame", 200, {}, undefined],
    [
      "a challenge in a frame",
      "subFrame",
      403,
      { "cf-mitigated": ["challenge"] },
      undefined,
    ],
    ["a 429 for a script", "script", 429, {}, undefined],
  ] satisfies [
    string,
    OnHeadersReceivedListenerDetails["resourceType"],
    number,
    Record<string, string[]>,
    HumanCheckReason | undefined,
  ][])("reads %s", (_, resourceType, statusCode, responseHeaders, reason) => {
    expect(
      responseHumanCheck({
        resourceType,
        responseHeaders,
        statusCode,
      }),
    ).toBe(reason);
  });
});
