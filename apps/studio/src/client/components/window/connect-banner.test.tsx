import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectBanner } from "./connect-banner";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    apps: vi.fn<() => Promise<unknown>>(),
    connectBannerAt: vi.fn<() => Promise<unknown>>(),
    connectBannerFailed: vi.fn<(input: object) => Promise<unknown>>(),
    connectBannerShown: vi.fn<(input: object) => Promise<unknown>>(),
    markWebSignedIn: vi.fn<(input: object) => Promise<unknown>>(),
    plans: vi.fn<() => Record<string, boolean> | undefined>(),
    remove: vi.fn<(input: object) => Promise<unknown>>(),
    setUp: vi.fn<(input: object) => Promise<unknown>>(),
    startOAuth: vi.fn<(input: object) => Promise<unknown>>(),
    startPlan: vi.fn(),
    toast: vi.fn<(message: string, data?: object) => void>(),
    toastError: vi.fn(),
  },
}));

MotionGlobalConfig.skipAnimations = true;

vi.mock("@/client/lib/toast", () => ({
  toast: Object.assign(mocks.toast, { error: mocks.toastError }),
}));

/** Presses the Undo of the toast that said `message`. */
function undoOfToast(message: string) {
  const said = mocks.toast.mock.calls.find(([text]) => text === message);
  const action = (said?.[1] as { action?: { onClick: () => void } })?.action;
  action?.onClick();
}

vi.mock("@/client/rpc/client", () => {
  const mutation =
    (mutationFn: (input: object) => Promise<unknown>) =>
    (options: object = {}) => ({ ...options, mutationFn });
  return {
    rpcClient: {
      apps: {
        connectBannerAt: {
          queryOptions: (options: { input: unknown }) => ({
            ...options,
            queryFn: mocks.connectBannerAt,
            queryKey: ["connectBannerAt", options.input],
          }),
        },
        connectBannerFailed: {
          mutationOptions: mutation(mocks.connectBannerFailed),
        },
        connectBannerShown: {
          mutationOptions: mutation(mocks.connectBannerShown),
        },
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: mocks.apps,
              queryKey: ["apps"],
            }),
          },
        },
        markWebSignedIn: { mutationOptions: mutation(mocks.markWebSignedIn) },
        remove: { call: mocks.remove },
        setUp: { mutationOptions: mutation(mocks.setUp) },
        startOAuth: { mutationOptions: mutation(mocks.startOAuth) },
      },
      preferences: {
        live: {
          get: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve({ suggestApps: true }),
              queryKey: ["preferences"],
            }),
          },
        },
      },
    },
  };
});

vi.mock("@/client/hooks/use-connected-plans", () => ({
  useConnectedPlans: mocks.plans,
  usePlanStanding: (provider: string) =>
    mocks.plans()?.[provider] === true ? "connected" : "neither",
}));
vi.mock("./use-plan-connect", () => ({
  usePlanConnect: () => ({ phase: () => "idle", start: mocks.startPlan }),
}));

const CHATGPT = {
  benefit: "search your past chats and saved memories",
  host: "chatgpt.com",
  name: "ChatGPT",
  signInKind: "web",
  site: "https://chatgpt.com",
  slug: "chatgpt",
};

const COSTCO = {
  benefit: "check your orders and find receipts",
  host: "www.costco.com",
  name: "Costco",
  signInKind: "web",
  site: "https://costco.com",
  slug: "costco",
};

function banner(url: string) {
  renderWithProviders(<ConnectBanner tabId="tab-1" url={url} />);
}

describe("ConnectBanner", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.apps.mockResolvedValue({ apps: [] });
    mocks.connectBannerFailed.mockResolvedValue(undefined);
    mocks.connectBannerShown.mockResolvedValue(undefined);
    mocks.markWebSignedIn.mockResolvedValue(undefined);
    mocks.remove.mockResolvedValue(undefined);
    mocks.plans.mockReturnValue({ chatgpt: false, claude: false, grok: false });
  });

  it("asks on an AI service's site whether to add the website or connect the plan", async () => {
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    banner("https://chatgpt.com/");
    expect(
      await screen.findByText(
        "Add ChatGPT to your Instrument apps to use it in your chats",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const card = await screen.findByRole("dialog");
    expect(within(card).getByText("ChatGPT website")).toBeTruthy();
    expect(
      within(card).getByText(
        "Use your Plus or Pro plan for chats in Instrument.",
      ),
    ).toBeTruthy();
    expect(mocks.setUp).not.toHaveBeenCalled();

    fireEvent.click(within(card).getByRole("button", { name: "Sign in" }));
    expect(mocks.startPlan).toHaveBeenCalledWith("chatgpt", { where: "app" });
    expect(mocks.setUp).not.toHaveBeenCalled();
  });

  it("adds an AI service's website from its card", async () => {
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    banner("https://chatgpt.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    const card = await screen.findByRole("dialog");
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { add: true, onSite: true, slug: "chatgpt" },
        expect.anything(),
      );
    });
  });

  it("adds an AI service's website in one press once its plan is connected", async () => {
    mocks.plans.mockReturnValue({ chatgpt: true, claude: false, grok: false });
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    banner("https://chatgpt.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { add: true, onSite: true, slug: "chatgpt" },
        expect.anything(),
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers nothing once an AI service's website is added", async () => {
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    mocks.apps.mockResolvedValue({
      apps: [
        {
          name: "ChatGPT",
          service: "chatgpt",
          slug: "chatgpt",
          status: "connected",
          type: "web",
        },
      ],
    });
    banner("https://chatgpt.com/");
    await waitFor(() => {
      expect(mocks.connectBannerShown).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    });
    expect(screen.queryByText(/Add ChatGPT/)).toBeNull();
  });

  it("closes on Not now's own press, with no menu", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("says the same line for every service, with no ⋯ menu", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    banner("https://www.costco.com/");
    expect(
      await screen.findByText(
        "Add Costco to your Instrument apps to use it in your chats",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/check your orders/)).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("adds a website on the press, records no sign-in, and offers Undo in a toast", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    mocks.setUp.mockResolvedValue({
      kind: "set-up",
      signsIn: true,
      slug: "costco",
    });
    banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        "Costco added to your apps",
        expect.objectContaining({ action: expect.anything() }),
      );
    });
    expect(
      screen.queryByText(
        "Add Costco to your Instrument apps to use it in your chats",
      ),
    ).toBeNull();
    expect(mocks.setUp).toHaveBeenCalledWith(
      { add: true, onSite: true, slug: "costco" },
      expect.anything(),
    );
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
    expect(mocks.startOAuth).not.toHaveBeenCalled();
    expect(mocks.connectBannerFailed).not.toHaveBeenCalled();

    undoOfToast("Costco added to your apps");
    expect(mocks.remove).toHaveBeenCalledWith({ slug: "costco" });
    // The strip stays gone on this tab; the site's chip still offers Add.
    expect(
      screen.queryByText(
        "Add Costco to your Instrument apps to use it in your chats",
      ),
    ).toBeNull();
  });

  it.each([
    [
      "setting it up fails",
      () => {
        mocks.setUp.mockRejectedValue(new Error("offline"));
      },
    ],
    [
      "setting it up is left to a chat",
      () => {
        mocks.setUp.mockResolvedValue({ kind: "agent" });
      },
    ],
  ])("lets the banner show on the host again when %s", async (_, arrange) => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    arrange();
    banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.connectBannerFailed).toHaveBeenCalledWith(
        { host: "www.costco.com" },
        expect.anything(),
      );
    });
  });

  it("adds a service with its own sign-in on its site too", async () => {
    mocks.connectBannerAt.mockResolvedValue({
      host: "app.intercom.com",
      name: "Intercom",
      signInKind: "sign-in",
      site: "https://intercom.com",
      slug: "intercom",
    });
    mocks.setUp.mockResolvedValue({
      kind: "set-up",
      signsIn: true,
      slug: "intercom",
    });
    banner("https://app.intercom.com/a/inbox");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        "Intercom added to your apps",
        expect.anything(),
      );
    });
    expect(mocks.setUp).toHaveBeenCalledWith(
      { add: true, onSite: true, slug: "intercom" },
      expect.anything(),
    );
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
    expect(mocks.startOAuth).not.toHaveBeenCalled();
  });

  it("sets up a server open to all as it is, with nothing to sign in to", async () => {
    mocks.connectBannerAt.mockResolvedValue({
      host: "www.weather.example",
      name: "Weather",
      site: "https://weather.example",
      slug: "weather",
    });
    mocks.setUp.mockResolvedValue({
      kind: "set-up",
      signsIn: false,
      slug: "weather",
    });
    banner("https://www.weather.example/");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { add: true, onSite: false, slug: "weather" },
        expect.anything(),
      );
    });
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
  });
});
