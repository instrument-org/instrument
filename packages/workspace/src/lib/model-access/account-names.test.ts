import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  chatGPTAccountProviderConfigs,
  chatGPTAccountsStatus,
  loadChatGPTAccounts,
  setChatGPTAccountName,
  signedOutChatGPTAccounts,
  signOutOfChatGPT,
} from "./chatgpt-account";
import {
  grokAccountProviderConfigs,
  grokAccountsStatus,
  loadGrokAccounts,
  setGrokAccountName,
  signedOutGrokAccounts,
  signOutOfGrok,
} from "./grok-account";
import { type ModelAccess } from "./model-access";

const token = (plan: string) =>
  [
    "header",
    Buffer.from(
      JSON.stringify({
        "https://api.openai.com/auth": { chatgpt_plan_type: plan },
      }),
    ).toString("base64url"),
    "signature",
  ].join(".");

/** An account, both services' fields in one, signed in for an hour yet. */
const account = (id: string, addedAt: number, fields: object = {}) => ({
  accessToken: token("plus"),
  addedAt,
  clientId: `client-${id}`,
  email: "sam@finchmail.example",
  expiresAt: Date.now() + 3_600_000,
  id,
  refreshToken: `refresh-${id}`,
  scopes: ["chatgpt.tokens.use.direct"],
  subject: `user-${id}`,
  ...fields,
});

let json: string;
const keyFiles: NonNullable<ModelAccess["keyFiles"]> = {
  canSave: () => Promise.resolve(true),
  read: () => Promise.resolve({ json, kind: "read" }),
  write: (_name, next) => {
    json = next;
    return Promise.resolve({ saved: true });
  },
};
const holds = (...accounts: { id: string }[]) => {
  json = JSON.stringify({
    registrations: Object.fromEntries(accounts.map((each) => [each.id, each])),
  });
};
const namesOnDisk = () =>
  (JSON.parse(json) as { accountNames?: object }).accountNames;

beforeEach(() => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  vi.spyOn(console, "warn").mockReturnValue();
});

afterEach(async () => {
  await loadChatGPTAccounts({ keyFiles: undefined });
  await loadGrokAccounts({ keyFiles: undefined });
  vi.unstubAllGlobals();
});

describe.each([
  {
    configs: chatGPTAccountProviderConfigs,
    load: loadChatGPTAccounts,
    setName: setChatGPTAccountName,
    signedOut: signedOutChatGPTAccounts,
    signOut: signOutOfChatGPT,
    status: () => chatGPTAccountsStatus().accounts,
    type: "ChatGPT",
  },
  {
    configs: grokAccountProviderConfigs,
    load: loadGrokAccounts,
    setName: setGrokAccountName,
    signedOut: signedOutGrokAccounts,
    signOut: signOutOfGrok,
    status: () => grokAccountsStatus().accounts,
    type: "Grok",
  },
])(
  "names for $type accounts",
  ({ configs, load, setName, signedOut, signOut, status }) => {
    const said = () =>
      status().map(({ address, label, name }) => ({ address, label, name }));
    const address = "sam@finchmail.example";

    it("labels an account by its name, keeps its address, and still has both after a restart", async () => {
      holds(account("a", 1), account("b", 2));
      await load({ keyFiles });
      await setName({ accountId: "b", name: "Work" });
      const named = [
        { address, label: address, name: undefined },
        { address, label: "Work", name: "Work" },
      ];
      expect(said()).toEqual(named);
      expect(configs().map(({ displayName }) => displayName)).toEqual([
        address,
        "Work",
      ]);

      await load({ keyFiles });
      expect(said()).toEqual(named);
    });

    it("goes back to telling two on one address apart by number once the name is cleared", async () => {
      holds(account("a", 1), account("b", 2));
      await load({ keyFiles });
      await setName({ accountId: "b", name: "Work" });
      await setName({ accountId: "b", name: "" });
      expect(said().at(1)).toEqual({
        address,
        label: `${address} (2)`,
        name: undefined,
      });
      expect(namesOnDisk()).toEqual({});
    });

    it("keeps the name of an account whose session ended, and forgets it on signing out", async () => {
      holds(
        account("a", 1),
        account("b", 2, { accessToken: undefined, refreshToken: undefined }),
      );
      await load({ keyFiles });
      await setName({ accountId: "b", name: "Work" });
      expect(signedOut()).toMatchObject([{ id: "b", label: "Work" }]);

      await signOut({ accountId: "b" });
      expect(status().map(({ id }) => id)).toEqual(["a"]);
      expect(namesOnDisk()).toEqual({});
    });

    it("refuses to name an account that isn't here", async () => {
      holds(account("a", 1));
      await load({ keyFiles });
      await expect(setName({ accountId: "b", name: "Work" })).rejects.toThrow();
      expect(namesOnDisk()).toBeUndefined();
    });
  },
);

it("words each ChatGPT account's plan from its token, and leaves out one it doesn't know", async () => {
  holds(
    account("a", 1),
    account("b", 2, { accessToken: token("team") }),
    account("c", 3, { accessToken: token("some_new_plan") }),
    account("d", 4, { accessToken: undefined, refreshToken: undefined }),
  );
  await loadChatGPTAccounts({ keyFiles });
  expect(chatGPTAccountsStatus().accounts.map(({ plan }) => plan)).toEqual([
    "Plus",
    "Business",
    undefined,
    undefined,
  ]);
});
