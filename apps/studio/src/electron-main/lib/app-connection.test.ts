import { type AppConnection } from "@instrument-org/workspace/electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type ConnectionOutcome,
  settleConnection,
  statusOf,
} from "./app-connection";

const mocks = vi.hoisted(() => ({
  calls: [] as unknown[],
}));

vi.mock("@/electron-main/lib/workspace-host-client", () => {
  const internal = {
    appConnections: {
      recordConnection: ({ patch, slug }: { patch: unknown; slug: string }) => {
        mocks.calls.push(["recordConnection", slug, patch]);
        return Promise.resolve();
      },
    },
    appStore: {
      appChanged: ({ happened, slug }: { happened: unknown; slug: string }) => {
        mocks.calls.push(["appChanged", slug, happened]);
        return Promise.resolve();
      },
    },
  };
  return { hostClient: () => ({ internal }) };
});
vi.mock("@/electron-main/browser-view/sign-in-cookies", () => ({
  dropSignInCookies: (...args: unknown[]) => {
    mocks.calls.push(["dropSignInCookies", ...args]);
  },
}));

beforeEach(() => {
  mocks.calls.length = 0;
  vi.useFakeTimers({ now: 1000 });
});

function connection(patch: Partial<AppConnection>): AppConnection {
  return { status: "connected", updatedAt: 0, ...patch };
}

const RECORDS: [string, AppConnection | undefined][] = [
  ["no record", undefined],
  ["connected on this manifest", connection({ manifestHash: "now" })],
  ["connected on another manifest", connection({ manifestHash: "before" })],
  ["connected with no manifest", connection({})],
  ["declined", connection({ status: "declined" })],
  ["failed", connection({ status: "failed" })],
  ["needs approval", connection({ status: "needs-approval" })],
  ["needs a key", connection({ status: "needs-key" })],
  ["needs a sign-in", connection({ status: "needs-sign-in" })],
];

const OUTCOMES: ConnectionOutcome[] = [
  { manifestHash: "now", status: "connected" },
  { status: "declined" },
  { error: "no client", status: "failed" },
  { approvedManifestHash: "now", status: "needs-approval" },
  { error: "refused", status: "needs-key" },
  { error: "expired", status: "needs-sign-in" },
];

describe("statusOf", () => {
  it("reads a record against the manifest as it is now", () => {
    expect(
      Object.fromEntries(
        RECORDS.map(([name, record]) => [name, statusOf(record, "now")]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "connected on another manifest": "stale",
        "connected on this manifest": "connected",
        "connected with no manifest": "stale",
        "declined": "declined",
        "failed": "failed",
        "needs a key": "needs-key",
        "needs a sign-in": "needs-sign-in",
        "needs approval": "needs-approval",
        "no record": "untested",
      }
    `);
  });
});

describe("settleConnection", () => {
  it("records each outcome and tells the chat only of the user's doing", async () => {
    const settled: Record<string, unknown[]> = {};
    for (const outcome of OUTCOMES) {
      mocks.calls.length = 0;
      await settleConnection("linear", outcome);
      settled[outcome.status] = [...mocks.calls];
    }
    expect(settled).toMatchInlineSnapshot(`
      {
        "connected": [
          [
            "recordConnection",
            "linear",
            {
              "account": undefined,
              "connectedAt": 1000,
              "error": undefined,
              "manifestHash": "now",
              "seenSignedIn": undefined,
              "signInCookieSites": undefined,
              "site": {
                "at": 1000,
                "by": "person",
                "state": "signed-in",
              },
              "status": "connected",
            },
          ],
          [
            "appChanged",
            "linear",
            {
              "event": "connected",
            },
          ],
        ],
        "declined": [
          [
            "dropSignInCookies",
            "linear",
          ],
          [
            "recordConnection",
            "linear",
            {
              "status": "declined",
            },
          ],
          [
            "appChanged",
            "linear",
            {
              "event": "declined",
            },
          ],
        ],
        "failed": [
          [
            "dropSignInCookies",
            "linear",
          ],
          [
            "recordConnection",
            "linear",
            {
              "error": "no client",
              "status": "failed",
            },
          ],
          [
            "appChanged",
            "linear",
            {
              "detail": "no client",
              "event": "failed",
            },
          ],
        ],
        "needs-approval": [
          [
            "dropSignInCookies",
            "linear",
          ],
          [
            "recordConnection",
            "linear",
            {
              "approvedManifestHash": "now",
              "status": "needs-approval",
            },
          ],
        ],
        "needs-key": [
          [
            "dropSignInCookies",
            "linear",
          ],
          [
            "recordConnection",
            "linear",
            {
              "error": "refused",
              "status": "needs-key",
            },
          ],
        ],
        "needs-sign-in": [
          [
            "dropSignInCookies",
            "linear",
          ],
          [
            "recordConnection",
            "linear",
            {
              "error": "expired",
              "status": "needs-sign-in",
            },
          ],
        ],
      }
    `);
  });

  it("writes the other sites a web sign-in left cookies on with the connection", async () => {
    await settleConnection("grok", {
      manifestHash: "now",
      signInCookieSites: [{ cookies: 7, site: "x.com" }],
      status: "connected",
    });
    expect(mocks.calls[0]).toMatchInlineSnapshot(`
      [
        "recordConnection",
        "grok",
        {
          "account": undefined,
          "connectedAt": 1000,
          "error": undefined,
          "manifestHash": "now",
          "seenSignedIn": undefined,
          "signInCookieSites": [
            {
              "cookies": 7,
              "site": "x.com",
            },
          ],
          "site": {
            "at": 1000,
            "by": "person",
            "state": "signed-in",
          },
          "status": "connected",
        },
      ]
    `);
  });
});
