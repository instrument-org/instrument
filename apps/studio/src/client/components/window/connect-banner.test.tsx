import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectBanner } from "./connect-banner";
import { signInsDueAtom } from "./use-connect-from-directory";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    apps: vi.fn<() => Promise<{ apps: object[]; commandLines?: object[] }>>(),
    connectBannerAt: vi.fn<() => Promise<unknown>>(),
    connectBannerFailed: vi.fn<(input: object) => Promise<unknown>>(),
    connectBannerShown: vi.fn<(input: object) => Promise<unknown>>(),
    markWebSignedIn: vi.fn<(input: object) => Promise<unknown>>(),
    plans: vi.fn<() => Record<string, boolean> | undefined>(),
    remove: vi.fn<(input: object) => Promise<unknown>>(),
    serviceAt: vi.fn<() => Promise<unknown>>(),
    setUp: vi.fn<(input: object) => Promise<unknown>>(),
    showAppPage: vi.fn<(slug: string) => void>(),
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

vi.mock("@/client/rpc/client", async () => {
  const mutation =
    (mutationFn: (input: object) => Promise<unknown>) =>
    (options: object = {}) => ({ ...options, mutationFn });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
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
        markWebSignedIn: { mutationOptions: mutation(mocks.markWebSignedIn) },
        serviceAt: {
          queryOptions: (options: { input: unknown }) => ({
            ...options,
            queryFn: mocks.serviceAt,
            queryKey: ["serviceAt", options.input],
          }),
        },
      },
      workspace: {
        apps: {
          startOAuth: { mutationOptions: mutation(mocks.startOAuth) },
          live: {
            list: {
              experimental_liveOptions: () => ({
                queryFn: async () => {
                  const { apps, commandLines = [] } = await mocks.apps();
                  return {
                    apps: apps.map(listedApp),
                    commandLines: commandLines.map(listedApp),
                  };
                },
                queryKey: ["apps"],
              }),
            },
          },
          remove: { call: mocks.remove },
          setUp: { mutationOptions: mutation(mocks.setUp) },
        },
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
    }),
  };
});

vi.mock("@/client/hooks/use-connected-plans", () => ({
  useConnectedPlans: mocks.plans,
  usePlanStanding: (provider: string) =>
    mocks.plans()?.[provider] === true ? "connected" : "neither",
}));
vi.mock("./use-show-app-page", () => ({
  useShowAppPage: () => mocks.showAppPage,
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
  return renderWithProviders(<ConnectBanner tabId="tab-1" url={url} />);
}

describe("ConnectBanner", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.apps.mockResolvedValue({ apps: [], commandLines: [] });
    mocks.connectBannerFailed.mockResolvedValue(undefined);
    mocks.connectBannerShown.mockResolvedValue(undefined);
    mocks.markWebSignedIn.mockResolvedValue(undefined);
    mocks.remove.mockResolvedValue(undefined);
    mocks.serviceAt.mockResolvedValue(null);
    mocks.plans.mockReturnValue({ chatgpt: false, claude: false, grok: false });
  });

  it.each([
    ["app", { apps: [{ service: "costco", slug: "costco" }] }],
    ["command line", { commandLines: [{ service: "costco", slug: "costco" }] }],
  ])("offers no service the workspace has an %s of", async (_what, here) => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    mocks.apps.mockResolvedValue({ apps: [], commandLines: [], ...here });
    banner("https://www.costco.com/");

    await waitFor(() => {
      expect(mocks.serviceAt).toHaveBeenCalled();
    });
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(mocks.connectBannerShown).not.toHaveBeenCalled();
  });

  it("offers nothing until the workspace's apps are read", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    let read: (apps: { apps: object[]; commandLines: object[] }) => void = () =>
      undefined;
    mocks.apps.mockReturnValue(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    const url = "https://www.costco.com/";
    const { queryClient } = banner(url);
    await waitFor(() => {
      expect(queryClient.getQueryData(["connectBannerAt", { url }])).toEqual(
        COSTCO,
      );
    });
    // Drawn with the answer in.
    await act(() => Promise.resolve());
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();

    read({ apps: [], commandLines: [] });

    expect(await screen.findByRole("button", { name: "Add" })).toBeTruthy();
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
        "Use your Plus or Pro subscription for chats in Instrument.",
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
        {
          add: true,
          address: "https://chatgpt.com/",
          slug: "chatgpt",
          way: "site",
        },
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
        {
          add: true,
          address: "https://chatgpt.com/",
          slug: "chatgpt",
          way: "site",
        },
        expect.anything(),
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes once an AI service's website is added some other way", async () => {
    mocks.connectBannerAt.mockResolvedValue(CHATGPT);
    const { queryClient } = banner("https://chatgpt.com/");
    expect(await screen.findByRole("button", { name: "Add" })).toBeTruthy();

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
    await queryClient.invalidateQueries({ queryKey: ["apps"] });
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
        "Added to your apps",
        expect.objectContaining({ action: expect.anything(), line: "Costco" }),
      );
    });
    expect(
      screen.queryByText(
        "Add Costco to your Instrument apps to use it in your chats",
      ),
    ).toBeNull();
    expect(mocks.setUp).toHaveBeenCalledWith(
      {
        add: true,
        address: "https://www.costco.com/",
        slug: "costco",
        way: "site",
      },
      expect.anything(),
    );
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
    expect(mocks.startOAuth).not.toHaveBeenCalled();
    expect(mocks.connectBannerFailed).not.toHaveBeenCalled();

    undoOfToast("Added to your apps");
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
        "Added to your apps",
        expect.objectContaining({ line: "Intercom" }),
      );
    });
    expect(mocks.setUp).toHaveBeenCalledWith(
      {
        add: true,
        address: "https://app.intercom.com/a/inbox",
        slug: "intercom",
        way: "site",
      },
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
        { add: true, address: "https://www.weather.example/", slug: "weather" },
        expect.anything(),
      );
    });
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
  });
});

describe("the strip over a waiting app's site", () => {
  const NOTION_SERVICE = {
    name: "Notion",
    signInKind: "sign-in",
    site: "https://notion.so",
    slug: "notion",
  };
  const notion = {
    authKind: "oauth",
    hasCredential: false,
    name: "Notion",
    service: "notion",
    slug: "notion",
    status: "untested",
    type: "mcp",
  };

  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.connectBannerAt.mockResolvedValue(null);
    mocks.serviceAt.mockResolvedValue(NOTION_SERVICE);
    mocks.plans.mockReturnValue({});
  });

  it("connects an app set up on another computer from its page, starting the sign-in in this window", async () => {
    mocks.apps.mockResolvedValue({ apps: [notion] });
    const { store } = banner("https://www.notion.so/workspace");

    expect(
      await screen.findByText("Connect Notion to use it in your chats"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(mocks.showAppPage).toHaveBeenCalledWith("notion");
    expect(store.get(signInsDueAtom).get("notion")).toBe("app");
  });

  it("asks to reconnect where the service signed the app out", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          ...notion,
          connection: {
            connectedAt: 1,
            error: "The service no longer accepts the sign-in.",
            status: "needs-sign-in",
            updatedAt: 2,
          },
          status: "needs-sign-in",
        },
      ],
    });
    banner("https://www.notion.so/workspace");

    expect(
      await screen.findByText("Reconnect Notion to use it in your chats"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
  });

  it("opens the page of one waiting on a key without starting a sign-in", async () => {
    mocks.apps.mockResolvedValue({
      apps: [{ ...notion, authKind: "bearer", status: "needs-key" }],
    });
    const { store } = banner("https://www.notion.so/workspace");

    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));

    expect(mocks.showAppPage).toHaveBeenCalledWith("notion");
    expect(store.get(signInsDueAtom).has("notion")).toBe(false);
  });

  it.each([
    [
      "another account of it is connected",
      [notion, { ...notion, slug: "notion-2", status: "connected" }],
    ],
    ["it is worked on its site", [{ ...notion, type: "web" }]],
    ["it never connected anywhere", [{ ...notion, neverConnected: true }]],
  ])("shows nothing when %s", async (_, apps) => {
    mocks.apps.mockResolvedValue({ apps });
    banner("https://www.notion.so/workspace");

    await waitFor(() => {
      expect(mocks.serviceAt).toHaveBeenCalled();
    });
    expect(
      screen.queryByRole("button", { name: /Connect|Sign in/ }),
    ).toBeNull();
  });

  it("goes on Not now", async () => {
    mocks.apps.mockResolvedValue({ apps: [notion] });
    banner("https://www.notion.so/workspace");

    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));

    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
  });
});
