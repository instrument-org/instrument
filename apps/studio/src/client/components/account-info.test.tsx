// Settings › Account while logged out: Continue with Google signs in from the
// card. The sign-in is the window's, so these render the card beside the
// window's outcome (`ConnectAnswers`) and check that it says where
// the sign-in goes whether or not the card is still up when it ends.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loginModalAtom } from "@/client/atoms/login-modal";
import { ConnectAnswers } from "@/client/components/studio-modals/connect-answers";
import {
  calls,
  landAccount,
  settleSignIn,
  signedOut,
} from "@/tests/instrument-sign-in-rpc";
import { renderWithDefaultStore } from "@/tests/render";

import { AccountInfo } from "./account-info";

const toastSuccess = vi.hoisted(() => vi.fn());

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/instrument-sign-in-rpc")).rpcClient,
}));

vi.mock("@/client/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast: { error: vi.fn(), success: toastSuccess },
}));

afterEach(() => {
  toastSuccess.mockClear();
  getDefaultStore().set(loginModalAtom, null);
});

const PAID = { account: { state: "active", tier: "paid" } };
const NO_PLAN = { account: { state: "none", tier: "free" } };

/** The card and the window's outcome, with Continue with Google pressed. */
async function pressContinue() {
  signedOut();
  const rendered = renderWithDefaultStore(
    <>
      <AccountInfo />
      <ConnectAnswers />
    </>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue with Google" }),
  );
  await waitFor(() => {
    expect(calls).toContain("auth.signInSocial");
  });
  return rendered;
}

/** Presses Continue with Google and finishes the sign-in with `status`. */
async function signInWith(status: unknown) {
  const { queryClient } = await pressContinue();
  await landAccount(queryClient, status);
  settleSignIn("signed-in");
}

const afterPage = () => getDefaultStore().get(loginModalAtom)?.props?.after;

describe("AccountInfo while logged out", () => {
  it("shows the signed-in toast once for an account with a plan", async () => {
    await signInWith(PAID);

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("Sam Rivera")).toBeDefined();
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("opens the log-in dialog on the plans for an account with no plan", async () => {
    await signInWith(NO_PLAN);

    await waitFor(() => {
      expect(afterPage()?.next.kind).toBe("plans");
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
      expect(afterPage()?.next.kind).toBe("notice");
    });
  });

  /** Presses Continue with Google, leaves Account, then finishes the sign-in. */
  async function signInAfterLeaving(status: unknown) {
    const { queryClient, rerender } = await pressContinue();
    rerender(<ConnectAnswers />);
    await landAccount(queryClient, status);
    settleSignIn("signed-in");
  }

  it("still shows the signed-in toast for a sign-in finished after leaving Account", async () => {
    await signInAfterLeaving(PAID);

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it("still opens the plans for a sign-in finished after leaving Account", async () => {
    await signInAfterLeaving(NO_PLAN);

    await waitFor(() => {
      expect(afterPage()?.next.kind).toBe("plans");
    });
  });

  it("says so under the button when the sign-in wasn’t finished, and goes nowhere", async () => {
    await pressContinue();
    settleSignIn("declined");

    expect(
      await screen.findByText("You didn’t finish signing in."),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Continue with Google" }),
    ).toBeDefined();
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("ends the sign-in in main on Cancel, and goes nowhere", async () => {
    await pressContinue();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel/ }));

    expect(calls).toContain("auth.cancelSignIn");
    expect(
      await screen.findByRole("button", { name: "Continue with Google" }),
    ).toBeDefined();
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
