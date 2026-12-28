// Settings › Account while signed out: Continue with Google signs in from the
// card. The sign-in is the window's, so these render the card beside the
// window's outcome (`ConnectAnswers`) and check that it says where
// the sign-in goes whether or not the card is still up when it ends.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loginModalAtom } from "@/client/atoms/login-modal";
import { ConnectAnswers } from "@/client/components/studio-modals/connect-answers";
import { LoginModal } from "@/client/components/studio-modals/login-modal";
import {
  answers,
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

const features = {
  dictation: { available: true },
  images: { available: true },
  search: { available: true },
};
const PAID = { account: { state: "active", tier: "paid" }, features };
const NO_PLAN = {
  account: {
    next: { action: "start-trial", label: "Start", page: "/welcome" },
    state: "plan-required",
    tier: "free",
  },
  features,
};

/** The card and the window's outcome, with Continue with Google pressed. */
async function pressContinue(also: Record<string, unknown> = {}) {
  signedOut();
  for (const [route, answer] of Object.entries(also)) {
    answers.set(route, answer);
  }
  const rendered = renderWithDefaultStore(
    <>
      <AccountInfo />
      <LoginModal />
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
async function signInWith(status: unknown, also?: Record<string, unknown>) {
  const { queryClient } = await pressContinue(also);
  await landAccount(queryClient, status);
  settleSignIn("signed-in");
}

const afterPage = () => getDefaultStore().get(loginModalAtom)?.props?.after;

describe("AccountInfo while signed out", () => {
  it("shows the signed-in toast once for an account with a plan", async () => {
    await signInWith(PAID);

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("Sam Rivera")).toBeDefined();
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("is done for someone with their own AI and no plan, saying what the account adds", async () => {
    await signInWith(NO_PLAN, {
      "workspace.providerConfig.live.list": [{ id: "key", type: "openai" }],
    });

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith(
        "Signed in to Instrument",
        expect.objectContaining({
          description:
            "You can use web search, dictation and image generation with any AI.",
        }),
      );
    });
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("asks someone with no AI what to chat with", async () => {
    await signInWith(NO_PLAN);

    expect(
      await screen.findByRole("heading", { name: "You’re signed in" }),
    ).toBeDefined();
    expect(toastSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start free trial" }));
    expect(calls).toContain("billing.openWebsite");
    fireEvent.click(screen.getByRole("button", { name: "Use my own AI" }));
    // The Add a provider sheet, in the dialog's place.
    expect(getDefaultStore().get(loginModalAtom)?.props?.after).toBeUndefined();
    expect(getDefaultStore().get(loginModalAtom)).not.toBeNull();
  });

  it("welcomes someone whose sign-in claimed an invite", async () => {
    await signInWith(PAID, {
      "auth.takeInvite": {
        endsAt: Date.UTC(2027, 0, 28, 12),
        from: "Priya",
        name: "Sam",
        shownAs: { months: 1, plan: "basic" },
      },
    });

    expect(
      await screen.findByRole("heading", { name: "Welcome, Sam" }),
    ).toBeDefined();
    expect(
      screen.getByText("Priya gave you a month of Basic. It ends January 28."),
    ).toBeDefined();
    expect(toastSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("opens the log-in dialog on its notice for an account whose payment failed", async () => {
    await signInWith({
      account: {
        next: { action: "update-card", label: "Update card", page: "/account" },
        state: "payment-failed",
        tier: "free",
      },
      features,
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
