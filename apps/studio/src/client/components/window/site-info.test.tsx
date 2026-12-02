import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SiteInfo } from "./site-info";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    ownApps: vi.fn<() => unknown[]>(),
    service: vi.fn<() => Promise<unknown>>(),
    setUp: vi.fn<(input: object) => Promise<unknown>>(),
    standing: vi.fn<() => string | undefined>(),
    startPlan: vi.fn(),
  },
}));

vi.mock("@/client/rpc/client", () => {
  const mutation =
    (mutationFn: (input: object) => Promise<unknown>) =>
    (options: object = {}) => ({ ...options, mutationFn });
  const query = (key: string, value: unknown) => ({
    queryFn: () => Promise.resolve(value),
    queryKey: [key],
  });
  return {
    rpcClient: {
      apps: {
        live: {
          list: { experimental_liveOptions: () => query("apps", { apps: [] }) },
        },
        markWebSignedIn: {
          mutationOptions: mutation(() => Promise.resolve()),
        },
        serviceAt: {
          queryOptions: () => ({
            queryFn: mocks.service,
            queryKey: ["serviceAt"],
          }),
        },
        setUp: { mutationOptions: mutation(mocks.setUp) },
      },
      browser: {
        live: {
          certificateExceptions: {
            experimental_liveOptions: () => query("exceptions", []),
          },
        },
        reenableCertificateWarnings: {
          mutationOptions: mutation(() => Promise.resolve()),
        },
      },
      browsingData: {
        site: { queryOptions: () => query("site", { cookies: 0 }) },
      },
    },
  };
});

vi.mock("@/client/hooks/use-connected-plans", () => ({
  usePlanStanding: mocks.standing,
}));
vi.mock("./use-plan-connect", () => ({
  usePlanConnect: () => ({ phase: () => "idle", start: mocks.startPlan }),
}));
vi.mock("./use-own-apps", () => ({ useOwnApps: mocks.ownApps }));
vi.mock("./apps-by-slug", () => ({ useAppsBySlug: () => new Map() }));
vi.mock("./page-capture-mark", () => ({
  SiteSettings: () => null,
  usePageCaptures: () => [],
}));

const CHATGPT = {
  benefit: "search your past chats and saved memories",
  name: "ChatGPT",
  signInKind: "web",
  site: "https://chatgpt.com",
  slug: "chatgpt",
};

/** ChatGPT as the person's own app: the website's record, or the plan alone. */
function ownChatGPT(record?: { status: string }) {
  return {
    name: "ChatGPT",
    record:
      record === undefined
        ? undefined
        : { name: "ChatGPT", service: "chatgpt", slug: "chatgpt", ...record },
    site: "https://chatgpt.com",
    sites: ["https://chatgpt.com"],
    slug: "chatgpt",
  };
}

async function openCard(url: string, chip: string) {
  renderWithProviders(<SiteInfo url={url} />);
  fireEvent.click(
    await screen.findByRole("button", { name: new RegExp(`${chip}$`) }),
  );
  return screen.findByRole("dialog");
}

describe("an AI service's site card", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.service.mockResolvedValue(CHATGPT);
  });

  it.each([
    {
      own: [],
      plan: ["Use your Plus or Pro plan for chats in Instrument.", "Sign in"],
      standing: "neither",
      state: "neither connected",
      website: "Connect",
    },
    {
      own: [ownChatGPT()],
      plan: ["Chats in Instrument can use your plan.", "Connected"],
      standing: "connected",
      state: "the plan connected",
      website: "Connect",
    },
    {
      own: [ownChatGPT({ status: "connected" })],
      plan: ["Use your Plus or Pro plan for chats in Instrument.", "Sign in"],
      standing: "neither",
      state: "the website connected",
      website: "Connected",
    },
    {
      own: [ownChatGPT({ status: "connected" })],
      plan: ["Chats in Instrument can use your plan.", "Connected"],
      standing: "connected",
      state: "both connected",
      website: "Connected",
    },
  ])(
    "shows the website and the plan with $state",
    async ({ own, plan: [planLine, planEnd], standing, website }) => {
      mocks.ownApps.mockReturnValue(own);
      mocks.standing.mockReturnValue(standing);
      const card = await openCard("https://chatgpt.com/", "ChatGPT");
      const websiteRow = within(card).getByText("ChatGPT website").parentElement
        ?.parentElement as HTMLElement;
      const planRow = within(card).getByText("ChatGPT plan").parentElement
        ?.parentElement as HTMLElement;
      expect(
        within(websiteRow).getByText(
          "Search your past chats and saved memories.",
        ),
      ).toBeTruthy();
      expect(
        website === "Connected"
          ? within(websiteRow).getByText("Connected")
          : within(websiteRow).getByRole("button", { name: website }),
      ).toBeTruthy();
      expect(within(planRow).getByText(planLine ?? "")).toBeTruthy();
      expect(
        planEnd === "Connected"
          ? within(planRow).getByText("Connected")
          : within(planRow).getByRole("button", { name: planEnd }),
      ).toBeTruthy();
    },
  );

  it("connects the website on its site from the card", async () => {
    mocks.ownApps.mockReturnValue([ownChatGPT()]);
    mocks.standing.mockReturnValue("connected");
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    const card = await openCard("https://chatgpt.com/", "ChatGPT");
    fireEvent.click(within(card).getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { onSite: true, slug: "chatgpt" },
        expect.anything(),
      );
    });
  });

  it("starts the plan's sign-in from the card", async () => {
    mocks.ownApps.mockReturnValue([]);
    mocks.standing.mockReturnValue("neither");
    const card = await openCard("https://chatgpt.com/", "ChatGPT");
    fireEvent.click(within(card).getByRole("button", { name: "Sign in" }));
    expect(mocks.startPlan).toHaveBeenCalledWith("chatgpt", { where: "app" });
  });

  it("says a Grok account has no SuperGrok plan, with nothing to press", async () => {
    mocks.service.mockResolvedValue({
      benefit: "search your past chats",
      name: "Grok",
      signInKind: "web",
      site: "https://grok.com",
      slug: "grok",
    });
    mocks.ownApps.mockReturnValue([
      {
        name: "Grok",
        record: {
          name: "Grok",
          service: "grok",
          slug: "grok",
          status: "connected",
        },
        site: "https://grok.com",
        sites: ["https://grok.com"],
        slug: "grok",
      },
    ]);
    mocks.standing.mockReturnValue("no-plan");
    const card = await openCard("https://grok.com/", "Grok");
    expect(
      within(card).getByText("Your account has no SuperGrok plan."),
    ).toBeTruthy();
    expect(within(card).getByText("Search your past chats.")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Sign in" })).toBeNull();
  });
});
