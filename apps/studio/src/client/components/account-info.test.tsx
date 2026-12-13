// Settings › Account while logged out: Continue with Google signs in from the
// card. The token lands partway through the sign-in, so these check that the
// card holds until the sign-in says where it goes.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loginModalAtom } from "@/client/atoms/login-modal";
import { renderWithDefaultStore } from "@/tests/render";

import { AccountInfo } from "./account-info";

const { answers, calls, signIn, toastSuccess } = vi.hoisted(() => {
  /** The answer `auth.signInSocial` is waiting to give, set per test. */
  const pending: { settle?: (outcome: string) => void } = {};
  return {
    /** What each query answers, by its path under `rpcClient`. */
    answers: new Map<string, unknown>(),
    /** Each call made, by its path. */
    calls: [] as string[],
    signIn: pending,
    toastSuccess: vi.fn(),
  };
});

const SIGNED_OUT_PLANS = { accounts: [] };

function signedOut() {
  answers.clear();
  answers.set("auth.live.hasToken", false);
  answers.set("user.live.me", null);
  answers.set("providerConfig.live.list", []);
  answers.set("chatgptAccount.live.status", SIGNED_OUT_PLANS);
  answers.set("claudeAccount.live.status", {
    accounts: [],
    kind: "signed-out",
  });
  answers.set("grokAccount.live.status", SIGNED_OUT_PLANS);
}

/** Any `rpcClient` path: queries answer from `answers`, calls are recorded. */
function rpcPath(path: string[]): unknown {
  const key = path.join(".");
  const options = () => ({
    queryFn: () => answers.get(key) ?? null,
    queryKey: path,
  });
  const end: Record<string, unknown> = {
    call: () => {
      calls.push(key);
      if (key === "auth.signInSocial") {
        return new Promise((resolve) => {
          signIn.settle = resolve;
        });
      }
      if (key === "auth.takeInvite") {
        return Promise.resolve(null);
      }
      if (key === "auth.cancelSignIn") {
        signIn.settle?.("canceled");
      }
      return new Promise(() => {});
    },
    experimental_liveOptions: options,
    key: () => path,
    mutationOptions: () => ({ mutationFn: () => Promise.resolve() }),
    queryOptions: options,
  };
  return new Proxy(end, {
    get: (target, name) =>
      typeof name === "string" && name in target
        ? target[name]
        : rpcPath([...path, String(name)]),
  });
}

vi.mock("@/client/rpc/client", () => ({ rpcClient: rpcPath([]) }));

vi.mock("@/client/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast: { error: vi.fn(), success: toastSuccess },
}));

afterEach(() => {
  calls.length = 0;
  signIn.settle = undefined;
  toastSuccess.mockClear();
  getDefaultStore().set(loginModalAtom, null);
});

/**
 * Presses Continue with Google, then, while the browser has it, lands the
 * account's token and its status as main does, before the sign-in answers.
 */
async function signInWith(status: unknown, outcome = "signed-in") {
  signedOut();
  const { queryClient } = renderWithDefaultStore(<AccountInfo />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue with Google" }),
  );
  await waitFor(() => {
    expect(calls).toContain("auth.signInSocial");
  });
  answers.set("auth.live.hasToken", true);
  answers.set("user.live.me", {
    email: "sam@example.com",
    id: "user-1",
    name: "Sam Rivera",
  });
  answers.set("billing.status", status);
  await act(() => queryClient.invalidateQueries());
  act(() => {
    signIn.settle?.(outcome);
  });
  return queryClient;
}

describe("AccountInfo while logged out", () => {
  it("shows the signed-in toast for an account with a plan once its sign-in finishes", async () => {
    await signInWith({ account: { state: "active", tier: "paid" } });

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("Sam Rivera")).toBeDefined();
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("opens the log-in dialog on the plans for an account with no plan", async () => {
    await signInWith({ account: { state: "none", tier: "free" } });

    await waitFor(() => {
      expect(
        getDefaultStore().get(loginModalAtom)?.props?.after?.next.kind,
      ).toBe("plans");
    });
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("opens the log-in dialog on its notice for an account whose payment failed", async () => {
    await signInWith({
      account: {
        next: { action: "update-card", label: "Update card", page: "/account" },
        state: "payment-failed",
        tier: "free",
      },
    });

    await waitFor(() => {
      expect(
        getDefaultStore().get(loginModalAtom)?.props?.after?.next.kind,
      ).toBe("notice");
    });
  });

  it("says so under the button when the sign-in wasn’t finished, and goes nowhere", async () => {
    signedOut();
    renderWithDefaultStore(<AccountInfo />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(calls).toContain("auth.signInSocial");
    });
    act(() => {
      signIn.settle?.("declined");
    });

    expect(
      await screen.findByText("You didn’t finish signing in."),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Continue with Google" }),
    ).toBeDefined();
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
