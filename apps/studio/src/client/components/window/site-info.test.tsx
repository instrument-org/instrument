import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SiteInfo } from "./site-info";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addSite: vi.fn<(input: object) => Promise<unknown>>(),
    ask: vi.fn(),
    markWebSignedIn: vi.fn<(input: object) => Promise<unknown>>(),
    ownApps: vi.fn<() => unknown[]>(),
    service: vi.fn<() => Promise<unknown>>(),
    setUp: vi.fn<(input: object) => Promise<unknown>>(),
    siteName: vi.fn<() => Promise<unknown>>(),
    siteSkills: vi.fn<() => Promise<unknown> | undefined>(),
    standing: vi.fn<() => string | undefined>(),
    startPlan: vi.fn(),
  },
}));

vi.mock("@/client/rpc/client", async () => {
  const mutation =
    (mutationFn: (input: object) => Promise<unknown>) =>
    (options: object = {}) => ({ ...options, mutationFn });
  const query = (key: string, value: unknown) => ({
    queryFn: () => Promise.resolve(value),
    queryKey: [key],
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      apps: {
        markWebSignedIn: {
          mutationOptions: mutation(mocks.markWebSignedIn),
        },
        serviceAt: {
          queryOptions: () => ({
            queryFn: mocks.service,
            queryKey: ["serviceAt"],
          }),
        },
        siteNameAt: {
          queryOptions: () => ({
            queryFn: mocks.siteName,
            queryKey: ["siteNameAt"],
          }),
        },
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
      skillOffers: {
        ofSite: {
          queryOptions: () => ({
            queryFn: () => mocks.siteSkills() ?? Promise.resolve(null),
            queryKey: ["ofSite"],
          }),
        },
      },
      workspace: {
        apps: {
          addSite: { mutationOptions: mutation(mocks.addSite) },
          live: {
            list: {
              experimental_liveOptions: () => query("apps", { apps: [] }),
            },
          },
          remove: { mutationOptions: mutation(() => Promise.resolve()) },
          setUp: { mutationOptions: mutation(mocks.setUp) },
        },

        skill: {
          list: {
            queryOptions: (options: object) => ({
              ...options,
              ...query("skills", [{ id: "docx", name: "docx" }]),
            }),
          },
        },
      },
    }),
  };
});

vi.mock("./context", async (importOriginal) => {
  const { createContext } = await import("react");
  return {
    ...(await importOriginal<object>()),
    WindowContext: createContext({ ask: mocks.ask }),
  };
});

vi.mock("@/client/hooks/use-connected-plans", () => ({
  usePlanStanding: mocks.standing,
}));
vi.mock("./use-plan-connect", () => ({
  usePlanConnect: () => ({ phase: () => "idle", start: mocks.startPlan }),
}));
vi.mock("./use-own-apps", () => ({
  // Every record has a look; the cases say only what they are about.
  useOwnApps: () =>
    (mocks.ownApps() as { record?: object }[]).map((app) => ({
      ...app,
      record: app.record && {
        look: { color: "#007fc3", isChosen: false },
        ...app.record,
      },
    })),
}));
vi.mock("./apps-by-slug", () => ({ useAppsBySlug: () => new Map() }));
vi.mock("./use-app-test", () => ({
  useAppTest: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("./site-sign-in", () => ({
  useSiteSignIn: () => ({ canOpen: true, isWaiting: false, open: vi.fn() }),
}));
vi.mock("./use-show-app-page", () => ({ useShowAppPage: () => vi.fn() }));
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
function ownChatGPT(record?: { status: string; type?: string }) {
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
      plan: [
        "Use your Plus or Pro subscription for chats in Instrument.",
        "Sign in",
      ],
      standing: "neither",
      state: "neither connected",
      website: "Add",
    },
    {
      own: [ownChatGPT()],
      plan: ["Chats in Instrument can use your subscription.", "Connected"],
      standing: "connected",
      state: "the plan connected",
      website: "Add",
    },
    {
      own: [ownChatGPT({ status: "connected" })],
      plan: [
        "Use your Plus or Pro subscription for chats in Instrument.",
        "Sign in",
      ],
      standing: "neither",
      state: "the website connected",
      website: "Connected",
    },
    {
      own: [ownChatGPT({ status: "connected" })],
      plan: ["Chats in Instrument can use your subscription.", "Connected"],
      standing: "connected",
      state: "both connected",
      website: "Connected",
    },
    {
      own: [ownChatGPT({ status: "needs-sign-in", type: "web" })],
      plan: ["Chats in Instrument can use your subscription.", "Connected"],
      standing: "connected",
      state: "the website added and not checked yet",
      website: "Added",
    },
  ])(
    "shows the website and the plan with $state",
    async ({ own, plan: [planLine, planEnd], standing, website }) => {
      mocks.ownApps.mockReturnValue(own);
      mocks.standing.mockReturnValue(standing);
      const card = await openCard("https://chatgpt.com/", "ChatGPT");
      const websiteRow = within(card).getByText("ChatGPT website").parentElement
        ?.parentElement as HTMLElement;
      const planRow = within(card).getByText("ChatGPT subscription")
        .parentElement?.parentElement as HTMLElement;
      expect(
        within(websiteRow).getByText(
          "Search your past chats and saved memories.",
        ),
      ).toBeTruthy();
      expect(
        website === "Connected" || website === "Added"
          ? within(websiteRow).getByText(website)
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

  it("adds the website on its site from the card", async () => {
    mocks.ownApps.mockReturnValue([ownChatGPT()]);
    mocks.standing.mockReturnValue("connected");
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    const card = await openCard("https://chatgpt.com/", "ChatGPT");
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

  it("starts the plan's sign-in from the card", async () => {
    mocks.ownApps.mockReturnValue([]);
    mocks.standing.mockReturnValue("neither");
    const card = await openCard("https://chatgpt.com/", "ChatGPT");
    fireEvent.click(within(card).getByRole("button", { name: "Sign in" }));
    expect(mocks.startPlan).toHaveBeenCalledWith("chatgpt", { where: "app" });
  });

  it("says a Grok account has no paid plan, with nothing to press", async () => {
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
      within(card).getByText("Your account has no Plus or Premium plan."),
    ).toBeTruthy();
    expect(within(card).getByText("Search your past chats.")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Sign in" })).toBeNull();
  });
});

describe("a website's site card", () => {
  const COSTCO = {
    benefit: "check your orders and find receipts",
    name: "Costco",
    signInKind: "web",
    site: "https://costco.com",
    slug: "costco",
  };

  /** Costco as the person's own web app, with its connection on this computer. */
  function ownCostco(record: { connection?: object; status: string }) {
    return {
      name: "Costco",
      record: {
        name: "Costco",
        service: "costco",
        slug: "costco",
        type: "web",
        ...record,
      },
      site: "https://costco.com",
      sites: ["https://costco.com"],
      slug: "costco",
    };
  }

  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.service.mockResolvedValue(COSTCO);
    mocks.standing.mockReturnValue(undefined);
  });

  it("offers to add it with the strip's line, and records no sign-in", async () => {
    mocks.ownApps.mockReturnValue([]);
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    const card = await openCard("https://www.costco.com/", "Costco");
    expect(
      within(card).getByText(
        "Add Costco to your Instrument apps to use it in your chats.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        {
          add: true,
          address: "https://www.costco.com/",
          slug: "costco",
          way: "site",
        },
        expect.anything(),
      );
    });
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();
  });

  it.each([
    {
      line: "Added",
      lit: true,
      record: { status: "needs-sign-in" },
      state: "added and not checked yet",
    },
    {
      line: "Added",
      lit: true,
      record: { status: "untested" },
      state: "added and never tested",
    },
    {
      line: "Signed out",
      lit: false,
      record: {
        connection: { connectedAt: 1, error: "expired" },
        status: "needs-sign-in",
      },
      state: "its sign-in lapsed",
    },
    {
      line: "Signed out",
      lit: false,
      record: {
        connection: { site: { at: 1, by: "chat", state: "signed-out" } },
        status: "needs-sign-in",
      },
      state: "seen signed out",
    },
    {
      line: "Connected",
      lit: true,
      record: { status: "connected" },
      state: "connected",
    },
  ])("lights its chip when $state: $lit", async ({ line, lit, record }) => {
    mocks.ownApps.mockReturnValue([ownCostco(record)]);
    renderWithProviders(<SiteInfo url="https://www.costco.com/" />);
    const chip = await screen.findByRole("button", { name: /Costco$/ });
    expect(chip.querySelector(".grayscale") === null).toBe(lit);
    fireEvent.click(chip);
    const card = await screen.findByRole("dialog");
    expect(within(card).getByText(line)).toBeTruthy();
  });
});

describe("the card at an address a service is known to live at", () => {
  const url = "https://acme.sanity.studio/structure";
  const SANITY = {
    name: "Sanity",
    signInKind: "sign-in",
    site: "https://sanity.io",
    slug: "sanity",
  };

  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.service.mockResolvedValue(SANITY);
    mocks.ownApps.mockReturnValue([]);
  });

  it("adds the service from the page the person is on", async () => {
    mocks.setUp.mockReturnValue(new Promise(() => undefined));
    const card = await openCard(url, "Sanity");
    fireEvent.click(await within(card).findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.setUp).toHaveBeenCalledWith(
        { add: true, address: url, slug: "sanity", way: "site" },
        expect.anything(),
      );
    });
  });

  it("shows the service's app where it is signed in to directly", async () => {
    mocks.ownApps.mockReturnValue([
      {
        name: "Sanity",
        record: {
          name: "Sanity",
          service: "sanity",
          slug: "sanity",
          status: "connected",
          type: "mcp",
        },
        site: "https://sanity.io",
        sites: ["https://sanity.io"],
        slug: "sanity",
      },
    ]);
    const card = await openCard(url, "Sanity");
    expect(
      await within(card).findByRole("button", { name: "Manage" }),
    ).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Add" })).toBeNull();
  });
});

describe("the card of a site the directory doesn't list", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.service.mockResolvedValue(null);
    mocks.siteName.mockResolvedValue("G2");
    mocks.standing.mockReturnValue(undefined);
    mocks.ownApps.mockReturnValue([]);
  });

  it("offers to add the site under its own name, in one press", async () => {
    mocks.addSite.mockReturnValue(new Promise(() => undefined));
    const card = await openCard(
      "https://www.g2.com/categories/crm",
      "View site information",
    );
    const box = (await within(card).findByText("G2")).closest(".border");
    expect(box?.textContent).toMatchInlineSnapshot(
      `"G2Not addedAddAdd G2 to your apps so chats can work in it while you’re signed in."`,
    );
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.addSite).toHaveBeenCalledWith(
        { name: "G2", url: "https://www.g2.com/categories/crm" },
        expect.anything(),
      );
    });
    expect(within(card).getByRole("button", { name: "Add" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("shows the added app's box with Manage once it is added", async () => {
    mocks.ownApps.mockReturnValue([
      {
        name: "G2",
        record: {
          name: "G2",
          slug: "g2",
          status: "needs-sign-in",
          type: "web",
        },
        site: "https://g2.com",
        sites: ["https://g2.com", "https://www.g2.com"],
        slug: "g2",
      },
    ]);
    const card = await openCard("https://www.g2.com/", "G2");
    expect(within(card).getByText("Added")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Manage" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("offers to add a server on the local network sent over plain http", async () => {
    mocks.siteName.mockResolvedValue("Home Assistant");
    const url = "http://homeassistant.local:8123/lovelace";
    const card = await openCard(url, "Not secure");
    fireEvent.click(await within(card).findByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(mocks.addSite).toHaveBeenCalledWith(
        { name: "Home Assistant", url },
        expect.anything(),
      );
    });
  });

  it("offers nothing on a public page sent over plain http", async () => {
    const card = await openCard("http://www.g2.com/", "Not secure");
    await waitFor(() => {
      expect(mocks.service).toHaveBeenCalled();
    });
    expect(within(card).queryByRole("button", { name: "Add" })).toBeNull();
    expect(mocks.siteName).not.toHaveBeenCalled();
  });
});

describe("a site that publishes skills", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.ownApps.mockReturnValue([]);
    mocks.service.mockResolvedValue(null);
    mocks.siteSkills.mockResolvedValue({
      from: "docs.example",
      skills: [
        {
          description: "Takes payments",
          name: "payments",
          source: "https://docs.example/payments/SKILL.md",
        },
        { name: "refunds", source: "https://docs.example/refunds/SKILL.md" },
        { name: "docx", source: "https://docs.example/docx/SKILL.md" },
      ],
      source: "https://docs.example/.well-known/agent-skills/index.json",
    });
  });

  it("shows its count beside the address, and lists them in its card to add one", async () => {
    renderWithProviders(<SiteInfo url="https://docs.example/guide" />);
    // The skill the workspace already has is left out of the count.
    fireEvent.click(await screen.findByRole("button", { name: "2 skills" }));
    const card = await screen.findByRole("dialog");
    fireEvent.click(
      within(card).getByRole("button", { name: /2 skills from this site/ }),
    );
    expect(within(card).getByText("Takes payments")).toBeTruthy();
    expect(within(card).queryByText("docx")).toBeNull();
    fireEvent.click(
      within(card).getByRole("button", { name: "Add “refunds”" }),
    );
    expect(mocks.ask).toHaveBeenCalledWith(
      'Add the "refunds" skill from https://docs.example/refunds/SKILL.md to my skills.',
      { from: undefined },
    );
  });
});

describe("a site's button", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.ownApps.mockReturnValue([]);
    mocks.service.mockResolvedValue(null);
  });

  it("drags the page's link out, by its address and title", async () => {
    renderWithProviders(
      <SiteInfo title="Guide" url="https://docs.example/guide" />,
    );
    const button = await screen.findByRole("button", {
      name: "View site information",
    });
    expect(button.getAttribute("draggable")).toBe("true");

    const data = new Map<string, string>();
    fireEvent.dragStart(button, {
      dataTransfer: {
        clearData: () => {
          data.clear();
        },
        setData: (type: string, value: string) => {
          data.set(type, value);
        },
        setDragImage: vi.fn(),
      },
    });
    fireEvent.dragEnd(button);

    expect(data.get("text/uri-list")).toBe("https://docs.example/guide");
    expect(data.get("text/html")).toBe(
      '<a href="https://docs.example/guide">Guide</a>',
    );
  });
});
