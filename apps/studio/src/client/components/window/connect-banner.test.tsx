import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
    setSuggestApps: vi.fn<(input: object) => Promise<unknown>>(),
    setUp: vi.fn<(input: object) => Promise<unknown>>(),
    startOAuth: vi.fn<(input: object) => Promise<unknown>>(),
    startPlan: vi.fn(),
  },
}));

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
        setSuggestApps: { mutationOptions: mutation(mocks.setSuggestApps) },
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
    mocks.setSuggestApps.mockResolvedValue(undefined);
    mocks.plans.mockReturnValue({ chatgpt: false, claude: false, grok: false });
  });

  it("asks on an AI service's site whether to connect the website or the plan", async () => {
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    banner("https://chatgpt.com/");
    expect(
      await screen.findByText(
        "Connect ChatGPT to search your past chats and saved memories",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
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

  it("connects an AI service's website from its card", async () => {
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    banner("https://chatgpt.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const card = await screen.findByRole("dialog");
    fireEvent.click(within(card).getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { onSite: true, slug: "chatgpt" },
        expect.anything(),
      );
    });
  });

  it("adds an AI service's website in one press once its plan is connected", async () => {
    mocks.plans.mockReturnValue({ chatgpt: true, claude: false, grok: false });
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    banner("https://chatgpt.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { onSite: true, slug: "chatgpt" },
        expect.anything(),
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers nothing once an AI service's website is connected", async () => {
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
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    });
    expect(screen.queryByText(/Connect ChatGPT/)).toBeNull();
  });

  it("closes on Not now's own press, with no menu", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps Don’t Suggest Apps in its ⋯ menu", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    banner("https://www.costco.com/");
    const more = await screen.findByRole("button", { name: "More" });
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Don’t Suggest Apps" }),
    );
    await waitFor(() => {
      expect(mocks.setSuggestApps).toHaveBeenCalledWith(
        { enabled: false },
        expect.anything(),
      );
    });
  });

  it("says what connecting the service lets the app do", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    banner("https://www.costco.com/");
    expect(
      await screen.findByText(
        "Connect Costco to check your orders and find receipts",
      ),
    ).toBeTruthy();
  });

  it("falls back to the plain line for a service with none of its own", async () => {
    mocks.connectBannerAt.mockResolvedValue({
      host: "app.intercom.com",
      name: "Intercom",
      signInKind: "sign-in",
      site: "https://intercom.com",
      slug: "intercom",
    });
    banner("https://app.intercom.com/a/inbox");
    expect(
      await screen.findByText("Connect Intercom to use it in your chats"),
    ).toBeTruthy();
  });

  it("connects a website on the press and leaves the page where it is", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    mocks.setUp.mockResolvedValue({
      kind: "set-up",
      signsIn: true,
      slug: "costco",
    });
    // The app shows as waiting on a sign-in between the two calls.
    mocks.apps.mockResolvedValue({
      apps: [
        {
          name: "Costco",
          service: "costco",
          slug: "costco",
          status: "needs-sign-in",
          type: "web",
        },
      ],
    });
    banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.markWebSignedIn).toHaveBeenCalledWith(
        { slug: "costco" },
        expect.anything(),
      );
    });
    expect(mocks.setUp).toHaveBeenCalledWith(
      { onSite: true, slug: "costco" },
      expect.anything(),
    );
    expect(mocks.startOAuth).not.toHaveBeenCalled();
    expect(mocks.connectBannerFailed).not.toHaveBeenCalled();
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
    [
      "connecting it fails",
      () => {
        mocks.setUp.mockResolvedValue({
          kind: "set-up",
          signsIn: true,
          slug: "costco",
        });
        mocks.markWebSignedIn.mockRejectedValue(new Error("offline"));
      },
    ],
  ])("lets the banner show on the host again when %s", async (_, arrange) => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    arrange();
    banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.connectBannerFailed).toHaveBeenCalledWith(
        { host: "www.costco.com" },
        expect.anything(),
      );
    });
  });

  it("connects a service with its own sign-in on its site too", async () => {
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
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.markWebSignedIn).toHaveBeenCalledWith(
        { slug: "intercom" },
        expect.anything(),
      );
    });
    expect(mocks.setUp).toHaveBeenCalledWith(
      { onSite: true, slug: "intercom" },
      expect.anything(),
    );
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
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { onSite: false, slug: "weather" },
        expect.anything(),
      );
    });
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
  });
});
