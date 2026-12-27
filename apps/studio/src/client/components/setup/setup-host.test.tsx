import { windowHoldsAtom } from "@/client/atoms/tab-navigation-block";
import { type SetupState } from "@/shared/setup";
import { renderWithDefaultStore } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SetupHost } from "./setup-host";
import {
  heldSetupStepAtom,
  useFinishSetup,
  useIsSetupUp,
} from "./use-setup-state";

// Setup's toaster reads the theme, which is not under test.
vi.mock("@/client/components/ui/toaster", () => ({ Toaster: () => null }));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => {}, theme: "light" }),
}));
vi.mock("@/client/components/network-status/network-status-pill", () => ({
  SetupNetworkStatusPill: () => null,
}));

// The host under test, not the choose-AI and free-account pages, which
// sign in and read billing: each draws its name and the host's ways on.
vi.mock("./step-pages", async (importOriginal) => {
  const { SETUP_PAGES } = await importOriginal<typeof import("./step-pages")>();
  const { SetupFooter, SetupPage } = await import("./kit/setup-page");
  const Page = ({
    isLast,
    onBack,
    onContinue,
    onFinish,
    step,
  }: import("./step-props").SetupStepProps) => (
    <SetupPage
      footer={
        <SetupFooter
          label={isLast ? "Finish" : "Continue"}
          onBack={onBack}
          onContinue={isLast ? onFinish : onContinue}
        />
      }
      title={step}
    />
  );
  return {
    SETUP_PAGES: {
      ...SETUP_PAGES,
      "free-account": Page,
      "choose-ai": Page,
    },
  };
});

const rpc = vi.hoisted(() => ({
  answer: vi.fn(),
  back: vi.fn(),
  finish: vi.fn(),
  pressMenuBar: vi.fn(),
}));

// The live state never answers here, so whatever setup draws comes from the
// preload's read as the window loaded: what keeps a first launch from showing
// the inbox for a frame before setup covers it.
vi.mock("@/client/rpc/client", async () => {
  const live = (key: string, data?: unknown) => ({
    experimental_liveOptions: () => ({
      queryFn: () => (data === undefined ? new Promise(() => {}) : data),
      queryKey: [key],
    }),
  });
  const mutation = (fn: (input: unknown) => void) => ({
    mutationOptions: () => ({ mutationFn: fn }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      apps: {
        live: { catalog: live("catalog") },
        onThisMac: {
          queryOptions: () => ({
            queryFn: () => new Promise(() => {}),
            queryKey: ["onThisMac"],
          }),
        },
      },
      workspace: { apps: { live: { list: live("apps") } } },
      preferences: { live: { get: live("preferences", {}) } },
      setup: {
        answer: mutation(rpc.answer),
        back: mutation(rpc.back),
        finish: mutation(rpc.finish),
        live: { state: live("setup") },
      },
      user: { live: { me: live("me") } },
      utils: {
        events: { windowFocusChanged: live("windowFocusChanged") },
      },
      window: {
        live: {
          menuBar: live("menuBar", [
            {
              enabled: true,
              id: 1,
              label: "File",
              submenu: [],
              type: "submenu",
            },
            {
              enabled: true,
              id: 2,
              label: "Help",
              submenu: [
                { enabled: true, id: 3, label: "Skip Setup…", type: "normal" },
              ],
              type: "submenu",
            },
          ]),
        },
        pressMenuBar: {
          call: (input: unknown) => Promise.resolve(rpc.pressMenuBar(input)),
        },
      },
    }),
  };
});

function loadedWith(step: SetupState["step"], back: SetupState["back"] = null) {
  window.api.initialSetupState = {
    back,
    facts: {
      folderSettled: true,
      hasInstrumentAccount: false,
      hasInstrumentPlan: false,
      hasOwnAI: false,
      hasUsableAI: false,
      hasWorkspace: true,
      lostFolder: null,
      isCheckingPlan: false,
      notificationsAskable: false,
      hasChats: false,
      testedBefore: false,
    },
    isNewStepOnly: false,
    step,
  };
}

afterEach(() => {
  window.api.initialSetupState = undefined;
  getDefaultStore().set(heldSetupStepAtom, null);
  rpc.answer.mockClear();
  rpc.back.mockClear();
  rpc.finish.mockClear();
});

it("has the Help menu itself off the Mac, where it covers the window's menu bar", async () => {
  vi.stubGlobal("electron", { process: { platform: "linux" } });
  loadedWith("choose-ai");
  renderWithDefaultStore(<SetupHost />);
  const help = await screen.findByRole("menuitem", { name: "Help" });
  expect(screen.queryByRole("menuitem", { name: "File" })).toBeNull();
  fireEvent.pointerDown(help, { button: 0 });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Skip Setup…" }));
  await vi.waitFor(() => {
    expect(rpc.pressMenuBar).toHaveBeenCalledWith({ id: 3 });
  });
  vi.unstubAllGlobals();
});

describe("useIsSetupUp", () => {
  it("counts a page held on screen after main has finished setup", () => {
    // Main's step is null once macOS answers the notification prompt, while
    // the page stays up until Continue: the window behind stays held.
    loadedWith(null);
    getDefaultStore().set(heldSetupStepAtom, {
      isNewStepOnly: true,
      step: "notifications",
    });
    const Probe = () => <p>{useIsSetupUp() ? "up" : "down"}</p>;
    renderWithDefaultStore(<Probe />);
    expect(screen.getByText("up")).toBeDefined();
  });
});

describe("SetupHost", () => {
  it("draws the step it loaded on, and holds the window with no close", () => {
    loadedWith("choose-ai");
    renderWithDefaultStore(<SetupHost />);
    expect(screen.getByRole("heading").textContent).toBe("choose-ai");
    const holds = getDefaultStore().get(windowHoldsAtom);
    expect(holds).toHaveLength(1);
    expect(holds[0]?.close).toBeUndefined();
  });

  it("answers the step on Continue", async () => {
    loadedWith("free-account");
    renderWithDefaultStore(<SetupHost />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await vi.waitFor(
      () => {
        expect(rpc.answer.mock.calls[0]?.[0]).toEqual({ step: "free-account" });
      },
      { interval: 1 },
    );
  });

  it("offers Back only where there is a step to go back to", async () => {
    loadedWith("free-account");
    const { unmount } = renderWithDefaultStore(<SetupHost />);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    unmount();
    loadedWith("free-account", "welcome-back");
    renderWithDefaultStore(<SetupHost />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await vi.waitFor(
      () => {
        expect(rpc.back.mock.calls[0]?.[0]).toEqual({ step: "free-account" });
      },
      { interval: 1 },
    );
  });

  it("finishes from All set after the last step, never only answering it", async () => {
    loadedWith("look");
    renderWithDefaultStore(<SetupHost />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Instrument" }),
    );
    await vi.waitFor(
      () => {
        expect(rpc.finish).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    expect(rpc.answer).not.toHaveBeenCalled();
  });

  it("finishes from the only step an update added", async () => {
    loadedWith("free-account");
    const loaded = window.api.initialSetupState;
    if (!loaded) {
      throw new Error("loadedWith sets the state");
    }
    window.api.initialSetupState = { ...loaded, isNewStepOnly: true };
    renderWithDefaultStore(<SetupHost />);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    await vi.waitFor(
      () => {
        expect(rpc.finish).toHaveBeenCalled();
      },
      { interval: 1 },
    );
  });

  it("goes on the finish press, before main says setup is down", async () => {
    // The live state never answers here, so main's step stays the one the
    // window loaded on.
    loadedWith("free-account");
    const loaded = window.api.initialSetupState;
    if (!loaded) {
      throw new Error("loadedWith sets the state");
    }
    window.api.initialSetupState = { ...loaded, isNewStepOnly: true };
    renderWithDefaultStore(<SetupHost />);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    await vi.waitFor(
      () => {
        expect(screen.queryByRole("heading")).toBeNull();
      },
      { interval: 1 },
    );
  });

  it("lets go of a held page when setup is finished from outside it", async () => {
    loadedWith(null);
    getDefaultStore().set(heldSetupStepAtom, {
      isNewStepOnly: false,
      step: "choose-ai",
    });
    const Skip = () => (
      <button onClick={useFinishSetup()} type="button">
        Skip setup
      </button>
    );
    renderWithDefaultStore(
      <>
        <SetupHost />
        <Skip />
      </>,
    );
    expect(screen.getByRole("heading").textContent).toBe("choose-ai");
    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    await vi.waitFor(
      () => {
        expect(screen.queryByRole("heading")).toBeNull();
      },
      { interval: 1 },
    );
    expect(rpc.finish).toHaveBeenCalled();
  });

  it("draws nothing and holds nothing when setup is down", () => {
    loadedWith(null);
    const { container } = renderWithDefaultStore(<SetupHost />);
    expect(container.textContent).toBe("");
    expect(getDefaultStore().get(windowHoldsAtom)).toHaveLength(0);
  });
});
