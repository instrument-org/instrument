/**
 * A stand-in `rpcClient` for driving an Instrument Google sign-in the way
 * main answers it. Mock the client with it:
 *
 *     vi.mock("@/client/rpc/client", async () => ({
 *       rpcClient: (await import("@/tests/instrument-sign-in-rpc")).rpcClient,
 *     }));
 *
 * Queries answer from `answers` by their path under `rpcClient`, calls are
 * recorded in `calls`, `auth.signInSocial` waits until `settleSignIn`, and
 * `auth.cancelSignIn` settles it as canceled, as main does.
 */
import { type QueryClient } from "@tanstack/react-query";
import { act } from "@testing-library/react";

import { fakeRpcClient } from "./rpc-client";

/** What each query answers, by its path under `rpcClient`. */
export const answers = new Map<string, unknown>();
/** Each call made, by its path. */
export const calls: string[] = [];

let settle: ((outcome: string) => void) | undefined;

/** Answers the sign-in waiting in `auth.signInSocial`. */
export function settleSignIn(outcome: string) {
  act(() => {
    settle?.(outcome);
  });
}

/** Signed out, with no AI of the person's own; forgets earlier calls. */
export function signedOut() {
  calls.length = 0;
  settle = undefined;
  answers.clear();
  answers.set("auth.live.hasToken", false);
  answers.set("user.live.me", null);
  answers.set("workspace.providerConfig.live.list", []);
  answers.set("workspace.providerConfig.live.disabled", []);
  answers.set("notices.live.signedOut", []);
  answers.set("workspace.chatgptAccount.live.status", { accounts: [] });
  answers.set("claudeAccount.live.status", {
    accounts: [],
    kind: "signed-out",
  });
  answers.set("workspace.grokAccount.live.status", { accounts: [] });
}

/**
 * Lands the account's token and its billing status as main does partway
 * through a sign-in, before `auth.signInSocial` answers.
 */
export async function landAccount(queryClient: QueryClient, status: unknown) {
  answers.set("auth.live.hasToken", true);
  answers.set("user.live.me", {
    email: "sam@example.com",
    id: "user-1",
    name: "Sam Rivera",
  });
  answers.set("billing.status", status);
  await act(() => queryClient.invalidateQueries());
}

export const rpcClient = fakeRpcClient(
  {},
  {
    call: (route) => {
      calls.push(route);
      switch (route) {
        case "auth.cancelSignIn": {
          settle?.("canceled");
          return undefined;
        }
        case "auth.signInSocial": {
          return new Promise((resolve) => {
            settle = resolve;
          });
        }
        case "auth.takeInvite": {
          return answers.get(route) ?? null;
        }
        default: {
          return undefined;
        }
      }
    },
    mutate: () => null,
    query: (route) => answers.get(route) ?? null,
  },
);
