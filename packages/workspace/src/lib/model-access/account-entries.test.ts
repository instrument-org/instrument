import { expect, it, vi } from "vitest";

import { type WorkspaceConfig } from "../../types";
import {
  chatGPTAccountsStatus,
  loadChatGPTAccounts,
  signOutOfChatGPT,
} from "./chatgpt-account";
import {
  grokAccountsStatus,
  loadGrokAccounts,
  signOutOfGrok,
} from "./grok-account";

const readable = {
  addedAt: 1,
  clientId: "client-1",
  email: "casey@example.com",
  id: "ours",
  subject: "user-1",
};
// As a later build might write one, with its date as text.
const newer = { ...readable, addedAt: "2030-01-01", id: "newer" };

it.each([
  {
    accounts: () => chatGPTAccountsStatus().accounts,
    load: loadChatGPTAccounts,
    signOut: signOutOfChatGPT,
    type: "ChatGPT",
  },
  {
    accounts: () => grokAccountsStatus().accounts,
    load: loadGrokAccounts,
    signOut: signOutOfGrok,
    type: "Grok",
  },
])(
  "keeps the $type accounts beside one this build can't read, and signs out of that one too",
  async ({ accounts, load, signOut }) => {
    let json = JSON.stringify({ registrations: { newer, ours: readable } });
    const keyFiles: NonNullable<WorkspaceConfig["keyFiles"]> = {
      canSave: () => Promise.resolve(true),
      read: () => Promise.resolve({ json, kind: "read" }),
      write: (_name, next) => {
        json = next;
        return Promise.resolve({ saved: true });
      },
    };
    const kept = () =>
      Object.keys(
        (JSON.parse(json) as { registrations: object }).registrations,
      );
    vi.spyOn(console, "error").mockReturnValue();
    await load({ keyFiles, noteSignedOut: undefined });
    expect(accounts().map(({ id }) => id)).toEqual(["ours"]);

    await signOut({ accountId: "ours" });
    await vi.waitFor(() => {
      expect(kept()).toEqual(["newer"]);
    });

    await signOut({ accountId: "newer" });
    expect(kept()).toEqual([]);
    await load({ keyFiles: undefined, noteSignedOut: undefined });
  },
);
