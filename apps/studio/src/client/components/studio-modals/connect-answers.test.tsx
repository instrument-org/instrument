// The log-in dialog's Google sign-in, with the window's outcome beside it as
// the window root mounts them: an open dialog shows where the sign-in goes
// in place, and one closed while the browser had it leaves that to the
// window.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defaultModelModalAtom } from "@/client/atoms/default-model-modal";
import { loginModalAtom, openLogin } from "@/client/atoms/login-modal";
import { FreeAccountStep } from "@/client/components/setup/steps/free-account";
import { connectAnswers } from "@/client/lib/connect-answers";
import {
  answers,
  calls,
  landAccount,
  settleSignIn,
  signedOut,
} from "@/tests/instrument-sign-in-rpc";
import { renderWithDefaultStore } from "@/tests/render";

import { ConnectAnswers } from "./connect-answers";
import { LoginModal } from "./login-modal";

const toastSuccess = vi.hoisted(() => vi.fn());

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/instrument-sign-in-rpc")).rpcClient,
}));

vi.mock("@/client/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast: { error: vi.fn(), success: toastSuccess },
}));

vi.mock("@/client/components/terms-footer", () => ({
  TermsFooter: () => null,
}));

afterEach(() => {
  toastSuccess.mockClear();
  getDefaultStore().set(loginModalAtom, null);
  getDefaultStore().set(defaultModelModalAtom, null);
});

const PAID = { account: { state: "active", tier: "paid" } };
const NO_PLAN = { account: { state: "none", tier: "free" } };

/** Opens the log-in dialog and presses Continue with Google in it. */
async function pressContinue({
  defaultModel,
  reason,
}: { defaultModel?: string; reason?: "dictation" } = {}) {
  signedOut();
  answers.set("workspace.models.live.storedDefaultModelURI", defaultModel);
  const onCompleted = vi.fn();
  const { queryClient } = renderWithDefaultStore(
    <>
      <LoginModal />
      <ConnectAnswers />
    </>,
  );
  act(() => {
    openLogin({ instrumentOnly: true, reason }, onCompleted);
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue with Google" }),
  );
  await waitFor(() => {
    expect(calls).toContain("auth.signInSocial");
  });
  return { onCompleted, queryClient };
}

const closeDialog = () => {
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
};

const asked = () =>
  getDefaultStore().get(defaultModelModalAtom)?.connection ?? null;
const INSTRUMENT = { kind: "sign-in", provider: "instrument" };
const CLAUDE_MODEL =
  "anthropic/claude-sonnet?provider=claude-account&providerConfigId=claude-account";

describe("the default model after an Instrument sign-in with a plan", () => {
  it.each([
    { asks: INSTRUMENT, defaultModel: CLAUDE_MODEL, name: "another's model" },
    {
      asks: null,
      defaultModel:
        "instrument/auto?provider=instrument&providerConfigId=instrument",
      name: "one of Instrument's",
    },
    {
      asks: null,
      defaultModel: CLAUDE_MODEL,
      name: "another's, signed in for dictation",
      reason: "dictation" as const,
    },
  ])("is asked for by what new chats start on: $name", async (row) => {
    const { onCompleted, queryClient } = await pressContinue(row);
    await landAccount(queryClient, PAID);
    settleSignIn("signed-in");
    await waitFor(() => {
      expect(onCompleted).toHaveBeenCalledTimes(1);
    });
    expect(asked()).toEqual(row.asks);
  });

  it("is asked for once the dialog was closed mid-sign-in", async () => {
    const { queryClient } = await pressContinue({ defaultModel: CLAUDE_MODEL });
    closeDialog();
    await landAccount(queryClient, PAID);
    settleSignIn("signed-in");
    await waitFor(() => {
      expect(asked()).toEqual(INSTRUMENT);
    });
  });
});

describe("an Instrument sign-in from the log-in dialog", () => {
  it("shows the signed-in toast once and finishes the opening, with the dialog still open", async () => {
    const { onCompleted, queryClient } = await pressContinue();
    await landAccount(queryClient, PAID);
    settleSignIn("signed-in");

    await waitFor(() => {
      expect(onCompleted).toHaveBeenCalledTimes(1);
    });
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("goes on to the plans in place, with the dialog still open", async () => {
    const { onCompleted, queryClient } = await pressContinue();
    const opening = getDefaultStore().get(loginModalAtom);
    await landAccount(queryClient, NO_PLAN);
    settleSignIn("signed-in");

    expect(
      await screen.findByRole("heading", { name: "Choose a plan" }),
    ).toBeDefined();
    // The same opening, so finishing it still calls back what opened it.
    expect(getDefaultStore().get(loginModalAtom)).toBe(opening);
    expect(onCompleted).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("still shows the signed-in toast once the dialog was closed mid-sign-in", async () => {
    const { queryClient } = await pressContinue();
    closeDialog();
    await landAccount(queryClient, PAID);
    settleSignIn("signed-in");

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    });
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });

  it("opens the dialog again on the plans once it was closed mid-sign-in", async () => {
    const { queryClient } = await pressContinue();
    closeDialog();
    await landAccount(queryClient, NO_PLAN);
    settleSignIn("signed-in");

    await waitFor(() => {
      expect(
        getDefaultStore().get(loginModalAtom)?.props?.after?.next.kind,
      ).toBe("plans");
    });
    expect(
      await screen.findByRole("heading", { name: "Choose a plan" }),
    ).toBeDefined();
  });

  it("says so in place when the sign-in wasn’t finished", async () => {
    await pressContinue();
    settleSignIn("declined");

    expect(
      await screen.findByText("You didn’t finish signing in."),
    ).toBeDefined();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("ends the sign-in in main on Cancel, and goes nowhere", async () => {
    const { onCompleted } = await pressContinue();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel/ }));

    expect(calls).toContain("auth.cancelSignIn");
    expect(
      await screen.findByRole("button", { name: "Continue with Google" }),
    ).toBeDefined();
    expect(onCompleted).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe("an Instrument sign-in from setup", () => {
  it("is setup's to go on from, with no toast or plans of the window's", async () => {
    signedOut();
    const onContinue = vi.fn();
    const { queryClient } = renderWithDefaultStore(
      <>
        <FreeAccountStep
          hold={() => {}}
          isLast={false}
          isNewStepOnly={false}
          onContinue={onContinue}
          onFinish={() => {}}
          step="free-account"
        />
        <ConnectAnswers />
      </>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(calls).toContain("auth.signInSocial");
    });
    await landAccount(queryClient, NO_PLAN);
    settleSignIn("signed-in");

    await waitFor(() => {
      expect(onContinue).toHaveBeenCalledTimes(1);
    });
    expect(connectAnswers()).toEqual([]);
    expect(getDefaultStore().get(loginModalAtom)).toBeNull();
  });
});
