import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { defaultModelModalAtom } from "@/client/atoms/default-model-modal";
import { loginModalAtom, openLogin } from "@/client/atoms/login-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { openPlans } from "@/client/lib/billing-website";
import { feedbackReport } from "@/client/lib/problem-reports";
import { renderWithDefaultStore } from "@/tests/render";
import { type WebsiteWaitState } from "@/shared/website-wait";

import { LoginModal } from "./login-modal";
import { WebsiteWaitModal } from "./website-wait-modal";

const main = vi.hoisted(() => ({
  calls: [] as string[],
  defaultModel: undefined as string | undefined,
  isOurs: true,
  state: { late: null, wait: null } as unknown,
}));
const toastSuccess = vi.hoisted(() => vi.fn());

vi.mock("@/client/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast: { error: vi.fn(), success: toastSuccess },
}));
vi.mock("@/client/rpc/client", async () => {
  const called = (name: string, answer: () => unknown) => ({
    call: () => {
      main.calls.push(name);
      return Promise.resolve(answer());
    },
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      auth: {
        cancelSignIn: called("cancelSignIn", () => undefined),
        live: {
          websiteWait: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve(main.state),
              queryKey: ["websiteWait"],
            }),
          },
        },
        openWebsiteAgain: called("openWebsiteAgain", () => undefined),
        takeLatePlan: called("takeLatePlan", () => main.isOurs),
      },
      workspace: {
        models: {
          live: {
            storedDefaultModelURI: {
              experimental_liveOptions: () => ({
                queryFn: () => Promise.resolve(main.defaultModel ?? null),
                queryKey: ["defaultModel"],
              }),
            },
          },
        },
      },
      billing: {
        openWebsite: called("openWebsite", () => ({ id: 1 })),
      },
    }),
  };
});
// The log-in page the dialog waits in front of.
vi.mock("@/client/components/studio-modals/instrument-log-in", () => ({
  AfterInstrumentSignIn: () => null,
  InstrumentLogInPage: () => <p>log-in page</p>,
  useHasOwnAI: () => false,
}));
vi.mock("@/client/components/studio-modals/add-provider-sheet", () => ({
  AddProviderSheet: () => <p>provider sheet</p>,
}));

const PLANS = { id: 1, stage: "plans", wants: "plan" } as const;
const LANDED = { got: "plan", id: 1, stage: "landed" } as const;

beforeEach(() => {
  main.calls = [];
  main.defaultModel = undefined;
  main.isOurs = true;
  getDefaultStore().set(defaultModelModalAtom, null);
  main.state = { late: null, wait: null };
  toastSuccess.mockClear();
});

function renderModals(first: Partial<WebsiteWaitState> = {}) {
  main.state = { late: null, wait: null, ...first };
  const { queryClient } = renderWithDefaultStore(
    <>
      <LoginModal />
      <WebsiteWaitModal />
    </>,
  );
  /** What main says next. */
  return async (state: Partial<WebsiteWaitState>) => {
    await act(async () => {
      queryClient.setQueryData(["websiteWait"], {
        late: null,
        wait: null,
        ...state,
      });
      // The cache tells its readers on the next macrotask.
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  };
}

const button = (name: RegExp | string) => screen.getByRole("button", { name });

describe("WebsiteWaitModal", () => {
  it("waits, then changes to the plan in place", async () => {
    const say = renderModals({ wait: PLANS });
    const dialog = await screen.findByRole("alertdialog", {
      name: "Finish in your browser",
    });
    expect(screen.getByText("Choosing a plan in your browser")).toBeDefined();
    fireEvent.click(button("Reopen the page"));
    expect(main.calls).toEqual(["openWebsiteAgain"]);

    await say({ wait: LANDED });
    expect(screen.getByRole("alertdialog", { name: "You’re subscribed" })).toBe(
      dialog,
    );
    expect(screen.queryByText("Choosing a plan in your browser")).toBeNull();
    expect(button(/Continue/)).toBeDefined();
  });

  it("names what Google is for, and what started on the website", async () => {
    const say = renderModals({
      wait: { id: 1, purpose: "images", stage: "google" },
    });
    expect(
      await screen.findByText(
        "Sign in with Google to use image generation with a free Instrument account.",
      ),
    ).toBeDefined();
    // The terms are for making the account, which only Google's page does.
    expect(screen.getByText(/Terms of Service/)).toBeDefined();
    await say({ wait: { id: 1, stage: "plans", wants: "trial" } });
    expect(
      screen.getByText("Starting your free trial in your browser"),
    ).toBeDefined();
    expect(screen.queryByText(/Terms of Service/)).toBeNull();
    await say({ wait: { got: "trial", id: 1, stage: "landed" } });
    expect(screen.getByText("Your free trial has started")).toBeDefined();
  });

  it("is closed by Cancel and by Escape, before main has answered", async () => {
    const say = renderModals({ wait: PLANS });
    fireEvent.click(await screen.findByRole("button", { name: /Cancel/ }));
    expect(main.calls).toEqual(["cancelSignIn"]);
    expect(screen.queryByRole("alertdialog", { hidden: false })).toBeNull();

    await say({ wait: { ...PLANS, id: 2 } });
    fireEvent.keyDown(await screen.findByRole("alertdialog"), {
      key: "Escape",
    });
    expect(main.calls).toEqual(["cancelSignIn", "cancelSignIn"]);
  });

  it("goes on with what started it on Continue, and only then", async () => {
    const onContinue = vi.fn();
    openPlans(undefined, { onContinue });
    const say = renderModals({ wait: PLANS });
    await screen.findByText("Choosing a plan in your browser");
    await say({ wait: LANDED });
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.click(button(/Continue/));
    expect(onContinue).toHaveBeenCalledOnce();
    expect(main.calls).toContain("cancelSignIn");
  });

  it("offers the plans or their own AI with no plan yet, and no third answer", async () => {
    renderModals({ wait: { id: 1, stage: "no-plan" } });
    await screen.findByRole("alertdialog", {
      name: "You don’t have a plan yet",
    });
    expect(
      screen
        .getAllByRole("button")
        .map((one) => one.getAttribute("aria-label") ?? one.textContent),
    ).toEqual(["Close", "Use my own AI", expect.stringMatching(/^See plans/)]);

    fireEvent.click(button(/See plans/));
    expect(main.calls).toEqual(["openWebsiteAgain"]);
    expect(screen.getByRole("alertdialog")).toBeDefined();

    fireEvent.click(button("Use my own AI"));
    expect(main.calls).toEqual(["openWebsiteAgain", "cancelSignIn"]);
    expect(await screen.findByText("provider sheet")).toBeDefined();
  });

  it("is hidden by a modal another flow opens, and is back once that closes", async () => {
    renderModals({ wait: PLANS });
    await screen.findByText("Choosing a plan in your browser");
    act(() => {
      openReportDialog(
        feedbackReport({ surface: "usage-limit", tag: "other" }),
      );
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(main.calls).toEqual([]);

    act(() => {
      openLogin();
    });
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(await screen.findByRole("alertdialog")).toBeDefined();
  });

  describe("started from the log-in dialog", () => {
    const startFromLogin = async () => {
      const onCompleted = vi.fn();
      const say = renderModals();
      act(() => {
        openLogin({ instrumentOnly: true }, onCompleted);
      });
      const page = await screen.findByText("log-in page");
      await say({ wait: PLANS });
      await screen.findByText("Choosing a plan in your browser");
      return { onCompleted, page, say };
    };
    const isUnseen = (page: HTMLElement) =>
      page
        .closest("[data-slot=dialog-content]")
        ?.classList.contains("invisible");

    it("stands in for it, and gives it back once closed", async () => {
      const { onCompleted, page, say } = await startFromLogin();
      expect(isUnseen(page)).toBe(true);
      fireEvent.click(button(/Cancel/));
      await say({});
      await waitFor(() => {
        expect(isUnseen(page)).toBe(false);
      });
      expect(onCompleted).not.toHaveBeenCalled();
    });

    it("finishes it with the plan", async () => {
      const { onCompleted, page, say } = await startFromLogin();
      await say({ wait: LANDED });
      fireEvent.click(button(/Continue/));
      expect(onCompleted).toHaveBeenCalledOnce();
      expect(getDefaultStore().get(loginModalAtom)).toBeNull();
      expect(isUnseen(page)).toBe(true);
    });

    it("hands what it was for to the provider sheet", async () => {
      const { onCompleted, say } = await startFromLogin();
      await say({ wait: { id: 1, stage: "no-plan" } });
      fireEvent.click(button("Use my own AI"));
      expect(getDefaultStore().get(loginModalAtom)?.onCompleted).toBe(
        onCompleted,
      );
      expect(await screen.findByText("provider sheet")).toBeDefined();
      expect(screen.queryByText("log-in page")).toBeNull();
    });
  });
});

describe("the default model once a plan lands", () => {
  const asked = () =>
    getDefaultStore().get(defaultModelModalAtom)?.connection ?? null;
  const INSTRUMENT = { kind: "sign-in", provider: "instrument" };
  beforeEach(() => {
    main.defaultModel =
      "anthropic/claude-sonnet?provider=claude-account&providerConfigId=claude-account";
  });

  it("is asked for on Continue, when new chats start on another's", async () => {
    const say = renderModals({ wait: PLANS });
    await screen.findByText("Choosing a plan in your browser");
    await say({ wait: LANDED });
    expect(asked()).toBeNull();
    fireEvent.click(button(/Continue/));
    expect(asked()).toEqual(INSTRUMENT);
  });

  it("is not asked for by a wait given up", async () => {
    renderModals({ wait: PLANS });
    fireEvent.click(await screen.findByRole("button", { name: /Cancel/ }));
    expect(asked()).toBeNull();
  });

  it("is left alone for a stopped chat, which picks its own", async () => {
    const say = renderModals();
    act(() => {
      openLogin({ forStoppedChat: true });
    });
    await screen.findByText("provider sheet");
    await say({ wait: PLANS });
    await screen.findByText("Choosing a plan in your browser");
    await say({ wait: LANDED });
    fireEvent.click(button(/Continue/));
    expect(asked()).toBeNull();
  });

  it("is asked for after the toast of one that landed late", async () => {
    renderModals({ late: { got: "plan", id: 4 } });
    await waitFor(() => {
      expect(asked()).toEqual(INSTRUMENT);
    });
  });
});

describe("a plan that landed late", () => {
  it("is one toast, and no dialog", async () => {
    const say = renderModals({ late: { got: "plan", id: 4 } });
    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledExactlyOnceWith(
        "You’re subscribed",
        {
          description: "Instrument Auto is ready to use in your chats.",
        },
      );
    });
    await say({});
    expect(toastSuccess).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is left to the window main gave it to", async () => {
    main.isOurs = false;
    renderModals({ late: { got: "plan", id: 4 } });
    await waitFor(() => {
      expect(main.calls).toEqual(["takeLatePlan"]);
    });
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
