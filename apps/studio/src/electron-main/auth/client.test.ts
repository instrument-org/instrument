import {
  accountSignedIn,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ base: "https://api.instrument.work" }));
const browser = vi.hoisted(() => ({ opened: [] as string[] }));
const wait = vi.hoisted(() => ({ answered: [] as unknown[] }));
const machine = vi.hoisted(() => ({
  revoked: [] as string[],
  token: undefined as string | undefined,
  tokens: {} as Record<string, Record<string, string>>,
  workspaces: [] as { id: string; path: string }[],
}));

vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => api.base,
  platformApiOrigin: () => new URL(api.base).origin,
}));
vi.mock("@/electron-main/auth/website-wait", () => ({
  closeWebsiteWait: vi.fn(),
  googleAnswered: (id: number, answer: unknown) =>
    wait.answered.push([id, answer]),
  waitOnGoogle: () => ({ id: 7 }),
}));
vi.mock("@/electron-main/auth/state", () => ({
  getAuthServerPort: () => 51_234,
}));
vi.mock("@/electron-main/platform-api/headers", () => ({
  getAnonymousPlatformApiHeaders: () => ({}),
}));
vi.mock("@/electron-main/lib/sign-in-links", () => ({
  rememberSignInLink: vi.fn(),
}));
vi.mock("@/electron-main/lib/open-external", () => ({
  openExternal: (url: string) => {
    browser.opened.push(url);
    return Promise.resolve(true);
  },
}));
vi.mock("@/electron-main/lib/set-default-model", () => ({
  setDefaultModel: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/session", () => ({
  forgetSessionToken: vi.fn(),
  readBearerTokensIn: (keysDir: string) => machine.tokens[keysDir] ?? {},
  setSessionToken: vi.fn(),
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  getToken: () => machine.token,
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getUserDataDir: () => "/data",
}));
vi.mock("@/electron-main/lib/workspace-management", () => ({
  keysDirOf: (_userDataDir: string, workspace: { id: string }) =>
    `/keys/${workspace.id}`,
  listWorkspaces: () =>
    machine.workspaces.map((workspace) => ({
      ...workspace,
      isResolved: workspace.id === "here",
    })),
}));
vi.mock("@/electron-main/lib/workspace-run", () => ({
  getResolvedWorkspace: () => ({ id: "here" }),
}));
vi.mock("electron", () => ({ app: { isPackaged: false } }));
vi.mock("better-auth/client", () => ({
  createAuthClient: () => ({
    signOut: ({
      fetchOptions,
    }: {
      fetchOptions: { headers: { authorization: string } };
    }) => {
      machine.revoked.push(fetchOptions.headers.authorization);
      return Promise.resolve({ error: null });
    },
  }),
}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  accountSignedIn: vi.fn(),
}));
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));

import {
  continueOnWebsite,
  receiveInstrumentCallback,
  signInSocial,
  signOut,
} from "./client";

describe("signInSocial", () => {
  it.each([
    ["models", "on-web", "https://instrument.work/welcome?port=51234"],
    ["trial", "on-web", "https://instrument.work/welcome?port=51234"],
    ["images", "signed-in", undefined],
  ] as const)(
    "pressed for %s, ends %s for an account the API sends to the plans",
    async (purpose, outcome, next) => {
      browser.opened = [];
      wait.answered = [];
      vi.stubGlobal("fetch", () =>
        Promise.resolve(
          Response.json({
            next: "https://instrument.work/welcome",
            token: "session",
            user: { email: "sam@example.com" },
          }),
        ),
      );
      const forImage = {
        chatId: ChatIdSchema.parse("header-chat"),
        sessionId: StoreId.newSessionId(),
      };
      const signIn = signInSocial({
        forImage,
        place: "dialog",
        purpose,
        windowId: 1,
      });
      const state = new URL(browser.opened[0] ?? "").searchParams.get("state");
      const page = await receiveInstrumentCallback(
        new URLSearchParams({ state: state ?? "", token: "once" }),
      );
      vi.unstubAllGlobals();
      expect(await signIn).toBe(outcome);
      // What wakes the session whose card for an image was pressed.
      expect(accountSignedIn).toHaveBeenLastCalledWith(forImage);
      expect(page).toEqual({
        email: "sam@example.com",
        ...(next && { next }),
        outcome: "signed-in",
      });
      expect(wait.answered).toEqual([[7, { on: next !== undefined }]]);
    },
  );
});

describe("continueOnWebsite", () => {
  it.each([
    [
      "https://instrument.work/welcome",
      "https://instrument.work/welcome?port=51234",
    ],
    [
      "https://staging.instrument.work/welcome",
      "https://staging.instrument.work/welcome?port=51234",
    ],
    [
      "https://tryinstrument.com/welcome",
      "https://tryinstrument.com/welcome?port=51234",
    ],
    [
      "https://staging.tryinstrument.com/welcome",
      "https://staging.tryinstrument.com/welcome?port=51234",
    ],
    ["http://instrument.work/welcome", undefined],
    ["https://instrument.work.evil.example/welcome", undefined],
    ["https://tryinstrument.com.evil.example/welcome", undefined],
    ["https://evilinstrument.work/welcome", undefined],
    ["https://evil.example/welcome", undefined],
    ["http://localhost:49110/welcome", undefined],
    ["not a url", undefined],
    [undefined, undefined],
  ])("sends %s on as %s", (next, expected) => {
    expect(continueOnWebsite(next, 51_234)).toBe(expected);
  });

  it("follows a local API to a local website", () => {
    api.base = "http://localhost:49100";
    expect(continueOnWebsite("http://localhost:49110/welcome", 51_234)).toBe(
      "http://localhost:49110/welcome?port=51234",
    );
    expect(
      continueOnWebsite("https://instrument.work/welcome", 51_234),
    ).toBeUndefined();
  });
});

describe("signOut", () => {
  it.each([
    ["ends a session no other workspace holds", "other-token", ["Bearer mine"]],
    ["keeps a session another workspace shares", "mine", []],
  ])("%s", async (_name, othersToken, revoked) => {
    api.base = "https://api.instrument.work";
    machine.revoked = [];
    machine.token = "mine";
    machine.workspaces = [
      { id: "here", path: "/here" },
      { id: "copy", path: "/copy" },
    ];
    machine.tokens = {
      "/keys/copy": { "https://api.instrument.work": othersToken },
      "/keys/here": { "https://api.instrument.work": "mine" },
    };
    await signOut();
    expect(machine.revoked).toEqual(revoked);
  });

  it("keeps a session studio-drive copied in from another application data", async () => {
    machine.revoked = [];
    machine.token = "mine";
    machine.workspaces = [{ id: "here", path: "/here" }];
    machine.tokens = {};
    vi.stubEnv("INSTRUMENT_SHARED_SESSION", "true");
    await signOut();
    vi.unstubAllEnvs();
    expect(machine.revoked).toEqual([]);
  });
});
