import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: "https://api.instrument.work",
  calls: [] as unknown[],
  complete: vi.fn(),
  pending: new Map<string, string>(),
  started: true,
  /** Whether the workspace's host process stopped for good after it started, so no workspace answers. */
  stoppedForGood: false,
  /** Runs once while the next read of a sign-in is answered, after the host took its answer. */
  whileAnswering: undefined as undefined | (() => Promise<void>),
}));

vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => mocks.api,
}));
vi.mock("@/electron-main/lib/directory-icons", () => ({
  directoryIconDataUri: vi.fn(),
  directoryIconFor: vi.fn(),
  iconDataUri: vi.fn(),
}));
vi.mock("@/electron-main/lib/icon-looks", () => ({
  lookOfIcon: vi.fn(),
  measureIconLooks: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/app-connections", () => ({
  appConnectionStore: { get: () => Promise.resolve(undefined) },
}));
vi.mock("@/electron-main/stores/workspace/app-credentials", () => ({}));
vi.mock("@/electron-main/stores/workspace/app-oauth", () => ({}));
vi.mock("@/electron-main/browser-view/history-intents", () => ({
  settleSignIn: (slug: string) => mocks.calls.push(["settleSignIn", slug]),
}));
vi.mock("@/electron-main/lib/app-connection", () => ({
  settleConnection: (slug: string, outcome: unknown) => {
    mocks.calls.push(["settleConnection", slug, outcome]);
    return Promise.resolve();
  },
}));
vi.mock("@instrument-org/workspace/electron", () => ({
  catalogEntryForApp: vi.fn(),
}));
vi.mock("@/electron-main/lib/workspace-host-client", () => {
  class WorkspaceNotStartedError extends Error {}
  async function answer<T>(value: T): Promise<T> {
    const meanwhile = mocks.whileAnswering;
    mocks.whileAnswering = undefined;
    await meanwhile?.();
    return value;
  }
  const internal = {
    appConnections: { completeMcpOAuth: mocks.complete },
    appSignIns: {
      cancelMcpOAuth: ({ state }: { state: string }) => {
        mocks.calls.push(["cancelMcpOAuth", state]);
        return Promise.resolve();
      },
      pendingSignIn: ({ state }: { state: string }) => {
        if (mocks.stoppedForGood) {
          return Promise.reject(new WorkspaceNotStartedError());
        }
        return answer(mocks.pending.get(state));
      },
    },
    appStore: {
      appChanged: ({ happened, slug }: { happened: unknown; slug: string }) => {
        mocks.calls.push(["appChanged", slug, happened]);
        return Promise.resolve();
      },
    },
  };
  return {
    hostClient: () => {
      if (!mocks.started) {
        throw new WorkspaceNotStartedError();
      }
      return { internal };
    },
    isWorkspaceNotStarted: (error: unknown) =>
      error instanceof WorkspaceNotStartedError,
    WorkspaceNotStartedError,
  };
});

import {
  appOAuthRelayUrl,
  appOAuthTokenUrl,
  receiveAppCallback,
  rememberAppsReady,
  signInRefusalOf,
} from "./apps";

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.pending = new Map([["waiting", "linear"]]);
  mocks.started = true;
  mocks.stoppedForGood = false;
  mocks.whileAnswering = undefined;
  mocks.complete.mockResolvedValue({
    connected: { opensIn: "app", slug: "linear" },
  });
  // Branded as the workspace brands it, whose schemas are mocked away here.
  rememberAppsReady();
});

describe("receiveAppCallback", () => {
  it("settles each way the browser can come back", async () => {
    const settled: Record<string, unknown> = {};
    for (const [name, query] of [
      ["a denial", "state=waiting&error=access_denied"],
      [
        "a vendor's refusal",
        "state=waiting&error=access_denied&error_description=AADSTS65001%3A+The+user+or+administrator+has+not+consented+to+use+the+application",
      ],
      ["an outage", "state=waiting&error=temporarily_unavailable"],
      ["an abandoned sign-in", "state=waiting"],
      ["a denial nobody waits on", "state=gone&error=access_denied"],
      ["no state", "code=code"],
      ["a code", "state=waiting&code=code"],
    ] as const) {
      mocks.calls.length = 0;
      const outcome = await receiveAppCallback(new URLSearchParams(query));
      settled[name] = { calls: [...mocks.calls], outcome };
    }
    expect(settled).toMatchInlineSnapshot(`
      {
        "a code": {
          "calls": [
            [
              "settleSignIn",
              "linear",
            ],
            [
              "appChanged",
              "linear",
              {
                "event": "connected",
              },
            ],
          ],
          "outcome": {
            "opensIn": "app",
            "outcome": "connected",
            "slug": "linear",
          },
        },
        "a denial": {
          "calls": [
            [
              "settleSignIn",
              "linear",
            ],
            [
              "cancelMcpOAuth",
              "waiting",
            ],
            [
              "settleConnection",
              "linear",
              {
                "status": "declined",
              },
            ],
          ],
          "outcome": {
            "outcome": "declined",
            "slug": "linear",
          },
        },
        "a denial nobody waits on": {
          "calls": [
            [
              "cancelMcpOAuth",
              "gone",
            ],
          ],
          "outcome": {
            "outcome": "expired",
          },
        },
        "a vendor's refusal": {
          "calls": [
            [
              "settleSignIn",
              "linear",
            ],
            [
              "cancelMcpOAuth",
              "waiting",
            ],
            [
              "settleConnection",
              "linear",
              {
                "ended": "refused",
                "error": "access_denied: AADSTS65001: The user or administrator has not consented to use the application",
                "status": "failed",
              },
            ],
          ],
          "outcome": {
            "outcome": "refused",
            "slug": "linear",
          },
        },
        "an abandoned sign-in": {
          "calls": [
            [
              "settleSignIn",
              "linear",
            ],
            [
              "cancelMcpOAuth",
              "waiting",
            ],
            [
              "settleConnection",
              "linear",
              {
                "error": "The service sent the sign-in back without finishing it.",
                "status": "failed",
              },
            ],
          ],
          "outcome": {
            "error": "The service sent the sign-in back without finishing it.",
            "outcome": "failed",
            "slug": "linear",
          },
        },
        "an outage": {
          "calls": [
            [
              "settleSignIn",
              "linear",
            ],
            [
              "cancelMcpOAuth",
              "waiting",
            ],
            [
              "settleConnection",
              "linear",
              {
                "error": "temporarily_unavailable",
                "status": "failed",
              },
            ],
          ],
          "outcome": {
            "error": "temporarily_unavailable",
            "outcome": "failed",
            "slug": "linear",
          },
        },
        "no state": {
          "calls": [],
          "outcome": {
            "outcome": "expired",
          },
        },
      }
    `);
  });

  it("records a sign-in that failed to finish", async () => {
    mocks.complete.mockResolvedValue({
      error: { message: "token refused", reason: "unauthorized" },
    });
    const outcome = await receiveAppCallback(
      new URLSearchParams("state=waiting&code=code"),
    );
    expect({ calls: mocks.calls, outcome }).toMatchInlineSnapshot(`
      {
        "calls": [
          [
            "settleSignIn",
            "linear",
          ],
          [
            "settleConnection",
            "linear",
            {
              "error": "token refused",
              "status": "failed",
            },
          ],
        ],
        "outcome": {
          "error": "token refused",
          "outcome": "failed",
          "slug": "linear",
        },
      }
    `);
  });
});

describe("receiveAppCallback before the workspace started", () => {
  it("finds no sign-in waiting", async () => {
    mocks.started = false;
    const outcome = await receiveAppCallback(
      new URLSearchParams("state=waiting&code=code"),
    );
    expect({ calls: mocks.calls, outcome }).toEqual({
      calls: [],
      outcome: { outcome: "expired" },
    });
  });
});

describe("receiveAppCallback once the workspace's host process stopped for good", () => {
  it("finds no sign-in waiting", async () => {
    mocks.stoppedForGood = true;
    const outcome = await receiveAppCallback(
      new URLSearchParams("state=waiting&code=code"),
    );
    expect({ calls: mocks.calls, outcome }).toEqual({
      calls: [],
      outcome: { outcome: "expired" },
    });
  });
});

describe("receiveAppCallback when the browser brings back one sign-in twice at once", () => {
  it("connects the app once and answers the other callback that its sign-in expired", async () => {
    const query = "state=waiting&code=code";
    // As the host answers: the first to finish the sign-in takes it, and
    // the other finds no sign-in waiting.
    mocks.complete
      .mockResolvedValueOnce({ connected: { opensIn: "app", slug: "linear" } })
      .mockResolvedValueOnce({ expired: true });
    let second: Awaited<ReturnType<typeof receiveAppCallback>> | undefined;
    // The second callback arrives while the first one's read of the sign-in
    // is on its way back, and reads it still waiting too.
    mocks.whileAnswering = async () => {
      second = await receiveAppCallback(new URLSearchParams(query));
    };

    const first = await receiveAppCallback(new URLSearchParams(query));

    expect([second, first]).toEqual([
      { opensIn: "app", outcome: "connected", slug: "linear" },
      { outcome: "expired" },
    ]);
    expect(
      mocks.calls.filter(
        (made) => (made as unknown[])[0] === "settleConnection",
      ),
    ).toEqual([]);
  });
});

describe("signInRefusalOf", () => {
  it.each([
    ["access_denied", undefined, "declined"],
    ["access_denied", "The user denied access", "declined"],
    [
      "access_denied",
      "AADSTS65004: User declined to consent to access the app.",
      "declined",
    ],
    [
      "access_denied",
      "The resource owner or authorization server denied the request.",
      "declined",
    ],
    [
      "access_denied",
      "AADSTS65001: The user or administrator has not consented to use the application.",
      "refused",
    ],
    [
      "access_denied",
      "AADSTS90094: Admin approval required for this app.",
      "refused",
    ],
    ["access_denied", "Blocked by your organization's policy.", "refused"],
    ["unauthorized_client", undefined, "refused"],
    ["invalid_client", "Client authentication failed", "refused"],
    ["consent_required", undefined, "refused"],
    ["server_error", undefined, "failed"],
    ["temporarily_unavailable", "Down for maintenance", "failed"],
  ] as const)("%s (%s) is %s", (error, description, expected) => {
    expect(signInRefusalOf({ description, error })).toBe(expected);
  });
});

describe("appOAuthRelayUrl", () => {
  it.each([
    ["https://api.instrument.work", "https://api.instrument.work"],
    [
      "https://staging.api.instrument.work",
      "https://staging.api.instrument.work",
    ],
    ["https://api.tryinstrument.com", "https://api.instrument.work"],
    ["http://localhost:49100", "https://staging.api.instrument.work"],
  ])("relays a sign-in for %s through %s", (api, relay) => {
    mocks.api = api;
    expect([appOAuthRelayUrl("linear"), appOAuthTokenUrl("linear")]).toEqual([
      `${relay}/oauth/linear/callback`,
      `${relay}/oauth/linear/token`,
    ]);
  });
});
