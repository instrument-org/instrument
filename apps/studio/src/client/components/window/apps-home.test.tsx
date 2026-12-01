import { osConventions } from "@/client/lib/utils";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppsHome, CatalogTile } from "./apps-home";

vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
const served = vi.hoisted(() => ({
  ask: vi.fn(),
  apps: [] as unknown[],
  catalog: [] as unknown[],
  closeReady: vi.fn(),
  closed: [] as string[],
  connect: vi.fn(),
  fromBrowser: [] as { host: string; slug: string }[],
  onThisMac: [] as { icon?: string; slug: string }[],
  /** What the tiles' gestures opened, page or site. */
  opened: [] as unknown[],
  plans: undefined as Record<string, boolean> | undefined,
  toSetUp: [] as string[],
}));
vi.mock("@/client/rpc/client", () => {
  const live = (key: string, read: () => unknown) => ({
    experimental_liveOptions: () => ({ queryFn: read, queryKey: [key] }),
  });
  return {
    rpcClient: {
      apps: {
        catalogByMeaning: {
          queryOptions: () => ({
            enabled: false,
            queryFn: () => [],
            queryKey: ["meaning"],
          }),
        },
        closeReadyToSetUp: {
          mutationOptions: () => ({ mutationFn: served.closeReady }),
        },
        fromBrowser: {
          queryOptions: ({ enabled }: { enabled: boolean }) => ({
            enabled,
            queryFn: () => served.fromBrowser,
            queryKey: ["fromBrowser"],
          }),
        },
        onThisMac: {
          queryOptions: ({ enabled }: { enabled: boolean }) => ({
            enabled,
            queryFn: () => served.onThisMac,
            queryKey: ["onThisMac"],
          }),
        },
        readyToSetUpClosed: {
          queryOptions: () => ({
            queryFn: () => served.closed,
            queryKey: ["readyToSetUpClosed"],
          }),
        },
        live: {
          catalog: live("catalog", () => served.catalog),
          list: live("list", () => ({
            apps: served.apps,
            invalid: [],
            toSetUp: served.toSetUp,
          })),
        },
      },
    },
  };
});
const { pressShortcut } = vi.hoisted(() => ({ pressShortcut: vi.fn() }));
vi.mock("@/client/components/window/drag/press-bookmark", () => ({
  pressShortcut,
}));
vi.mock("@/client/hooks/use-connected-plans", () => ({
  useConnectedPlans: () => served.plans,
}));
vi.mock("@/client/hooks/use-decision", () => ({
  useDecisionModelAvailable: () => false,
}));
vi.mock("@/client/components/window/context", () => ({
  useWindow: () => ({ ask: served.ask }),
}));
vi.mock("@/client/components/window/use-connect-from-directory", () => ({
  useConnectFromDirectory: () => ({ connect: served.connect }),
}));
vi.mock("@/client/components/window/app-menu", () => ({
  AppContextMenu: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/client/hooks/use-open-target", () => ({
  useOpenGestures: (target: unknown) => ({
    destinations: [],
    onContextMenu: () => undefined,
    opening: (onClick: () => void) => ({ onClick }),
    primary: {
      run: () => {
        served.opened.push(target);
      },
    },
  }),
  useShowOpenMenu: () => () => undefined,
}));

const figma: Parameters<typeof CatalogTile>[0]["entry"] = {
  authMethods: [],
  category: "design",
  description: "",
  domain: "figma.com",
  icon: undefined,
  interfaces: [],
  name: "Figma",
  signInKind: "sign-in",
  slug: "figma",
  tagline: "Design files, components, and variables.",
  tier: "featured",
};

describe("CatalogTile", () => {
  it.each([
    ["one not here by its tagline", [], figma.tagline],
    ["a connected one as signed in", ["connected"], "Signed in"],
    // A first run set Figma up, its test failed at once, and the tile still
    // read as connected.
    ["a failed one as not connected", ["failed"], "Couldn’t connect"],
    ["several by how many", ["connected", "failed"], "2 accounts"],
    // Set up on another computer, whose sign-in stays there.
    [
      "an untested one by the sign-in it needs",
      ["untested"],
      "Needs a sign-in",
    ],
  ] as const)("says %s", (_, statuses, line) => {
    renderWithProviders(
      <CatalogTile
        entry={figma}
        mine={statuses.map((status) => ({
          authKind: "oauth",
          hasCredential: false,
          slug: "figma",
          status,
          type: "mcp",
        }))}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  // A press opens the app itself where it has a website, and its page in
  // Instrument where it has none or where the page is how it is set up.
  it.each<
    [string, typeof figma, Parameters<typeof CatalogTile>[0]["mine"], string]
  >([
    ["a service not set up opens its site", figma, [], "https://figma.com"],
    [
      "one with a web app of its own opens that",
      { ...figma, home: "https://www.figma.com/files" },
      [],
      "https://www.figma.com/files",
    ],
    [
      "an app of the service here opens the site it says",
      figma,
      [
        {
          hasCredential: true,
          home: "https://www.figma.com/files",
          service: "figma",
          slug: "figma",
          status: "connected",
          type: "mcp",
        },
      ],
      "https://www.figma.com/files",
    ],
    [
      "one of the Mac's own apps opens its page",
      {
        ...figma,
        domain: "apple.com",
        family: "apple",
        interfaces: [
          { bundleId: "com.apple.Notes", format: "mac-app", name: "Notes" },
        ],
        name: "Notes",
        slug: "apple-notes",
      },
      [],
      "/apps/apple-notes",
    ],
    [
      "an AI whose plan is not connected opens its page",
      {
        ...figma,
        category: "ai",
        domain: "claude.ai",
        name: "Claude",
        slug: "claude",
      },
      [],
      "/apps/claude",
    ],
    [
      "an AI whose plan is connected opens its site",
      {
        ...figma,
        category: "ai",
        domain: "chatgpt.com",
        name: "ChatGPT",
        slug: "chatgpt",
      },
      [],
      "https://chatgpt.com",
    ],
  ])("%s", (_, entry, mine, opens) => {
    served.opened = [];
    const onOpen = vi.fn();
    renderWithProviders(
      <CatalogTile entry={entry} mine={mine} onOpen={onOpen} />,
    );
    fireEvent.click(screen.getByRole("button"));
    const where = opens.startsWith("/")
      ? onOpen.mock.calls.map(([slug]) => `/apps/${String(slug)}`)
      : served.opened.map((target) => (target as { url: string }).url);
    expect(where).toEqual([opens]);
  });
});

const notion: typeof figma = {
  ...figma,
  category: "notes",
  domain: "notion.com",
  name: "Notion",
  slug: "notion",
  tagline: "Docs and wikis.",
};
const slack: typeof figma = {
  ...figma,
  category: "mail",
  domain: "slack.com",
  name: "Slack",
  slug: "slack",
  tagline: "Channels and messages.",
};
const costco: typeof figma = {
  ...figma,
  category: "shopping",
  domain: "costco.com",
  name: "Costco",
  slug: "costco",
  tagline: "Orders and receipts.",
  tier: "listed",
};
const chatgpt: typeof figma = {
  ...figma,
  category: "ai",
  domain: "chatgpt.com",
  name: "ChatGPT",
  slug: "chatgpt",
  tagline: "Your chats.",
};
const claude: typeof figma = {
  ...chatgpt,
  domain: "claude.ai",
  name: "Claude",
  slug: "claude",
};

/** One of the workspace's apps, connected, that is the service named. */
function connected(entry: typeof figma, slug = entry.slug) {
  return {
    name: entry.name,
    service: entry.slug,
    slug,
    status: "connected",
    type: "mcp",
  };
}

function page(part?: Parameters<typeof AppsHome>[0]["part"]) {
  const onOpenApp = vi.fn();
  const onOpenPart = vi.fn();
  const rendered = renderWithProviders(
    <AppsHome onOpenApp={onOpenApp} onOpenPart={onOpenPart} part={part} />,
  );
  return { ...rendered, onOpenApp, onOpenPart };
}

beforeEach(() => {
  served.apps = [];
  served.ask.mockClear();
  served.catalog = [figma];
  served.closeReady.mockClear();
  served.closed = [];
  served.connect.mockClear();
  served.fromBrowser = [];
  served.onThisMac = [];
  served.opened = [];
  served.plans = { chatgpt: true, claude: false, grok: false };
  served.toSetUp = [];
});

describe("AppsHome search", () => {
  const monarch = {
    name: "Monarch Money",
    slug: "monarch",
    status: "connected",
    type: "web",
  };
  async function search(words: string) {
    const { onOpenApp } = page();
    await screen.findByRole("button", { name: "Design & creative" });
    fireEvent.change(screen.getByLabelText("Search apps"), {
      target: { value: words },
    });
    return onOpenApp;
  }

  // An app no service lists, named by its slug alone, hid the way to connect
  // one and was not shown itself, so the search came up blank.
  it.each(["monarch", "Monarch Money", "mon"])(
    "finds an app of your own no service lists by %s",
    async (words) => {
      served.apps = [monarch];
      const onOpenApp = await search(words);
      fireEvent.click(await screen.findByRole("button", { name: /Signed in/ }));
      expect(onOpenApp).toHaveBeenCalledWith("monarch");
    },
  );

  it("offers to connect a name nothing matches", async () => {
    await search("monarch");
    fireEvent.click(await screen.findByText("Connect monarch"));
    expect(served.ask).toHaveBeenCalledWith("Connect monarch", {
      from: undefined,
    });
  });

  it("shows a listed service's own app once", async () => {
    served.apps = [
      { ...monarch, name: "Figma", service: "figma", slug: "figma" },
    ];
    await search("figma");
    expect(await screen.findByText("Add another account")).toBeTruthy();
    // Its account, and the tile that adds one.
    expect(screen.getAllByText("Figma")).toHaveLength(2);
  });

  it("holds a link to the app's page from a tile that opens one, and nothing from one that connects", async () => {
    served.apps = [
      { ...monarch, name: "Figma", service: "figma", slug: "figma" },
    ];
    await search("figma");
    pressShortcut.mockClear();
    fireEvent.pointerDown(await screen.findByText("Add another account"));
    expect(pressShortcut).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getAllByText("Figma")[0]!);
    expect(pressShortcut).toHaveBeenCalledWith(expect.anything(), {
      href: "/apps/figma",
      title: "Figma",
    });
  });

  it("searches every app from a part of the page", async () => {
    served.catalog = [figma, costco];
    page("shopping");
    await screen.findByText("Orders and receipts.");
    expect(screen.queryByText(figma.tagline)).toBeNull();
    fireEvent.change(screen.getByLabelText("Search apps"), {
      target: { value: "figma" },
    });
    expect(await screen.findByText(figma.tagline)).toBeTruthy();
  });
});

describe("AppsHome cards", () => {
  beforeEach(() => {
    served.catalog = [figma, notion, slack, costco, chatgpt];
  });

  it("shows the directory as a card per category, the shared ones first under no name, then Personal and Work", async () => {
    page();
    await screen.findByRole("button", { name: "Shopping" });
    const labels = [...document.querySelectorAll("h2, h3, button[aria-label]")]
      .map((element) =>
        element.tagName === "BUTTON"
          ? element.getAttribute("aria-label")
          : `[${element.textContent}]`,
      )
      .filter((label) => label !== null);
    expect(labels).toMatchInlineSnapshot(`
      [
        "[All apps]",
        "Mail & messages",
        "Notes & docs",
        "[Personal]",
        "AI",
        "Shopping",
        "[Work]",
        "Design & creative",
      ]
    `);
    // A card names its category and says nothing of how many it has.
    expect(screen.getByRole("button", { name: "Shopping" }).textContent).toBe(
      "Shopping",
    );
  });

  it("opens a category as a page of its own, which lists its services", async () => {
    const { onOpenPart, unmount } = page();
    fireEvent.click(await screen.findByRole("button", { name: "Shopping" }));
    expect(onOpenPart).toHaveBeenCalledWith("shopping");
    unmount();

    const { onOpenApp } = page("shopping");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Shopping" }),
    ).toBeTruthy();
    expect(screen.queryByText("All apps")).toBeNull();
    fireEvent.click(await screen.findByText("Orders and receipts."));
    expect(onOpenApp).not.toHaveBeenCalled();
    expect(served.opened).toEqual([
      { kind: "page", url: "https://costco.com" },
    ]);
  });
});

describe("AppsHome your apps", () => {
  it("shows them on one line, each opening its app, with no way to the rest while they all fit", async () => {
    served.apps = [connected(figma)];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByRole("button", { name: "Figma" }));
    expect(onOpenApp).toHaveBeenCalledWith("figma");
    expect(screen.queryByRole("button", { name: /^All \d/ })).toBeNull();
  });

  it("says an app that waits on something is waiting", async () => {
    served.apps = [{ ...connected(figma), status: "needs-sign-in" }];
    page();
    expect(
      await screen.findByRole("button", { name: "Figma, Needs a sign-in" }),
    ).toBeTruthy();
  });

  it("counts them all as the way to the rest, which is a page of its own", async () => {
    served.apps = Array.from({ length: 9 }, (_, index) => ({
      name: `App ${index}`,
      slug: `app-${index}`,
      status: "connected",
      type: "web",
    }));
    const { onOpenPart, unmount } = page();
    fireEvent.click(await screen.findByRole("button", { name: "All 9" }));
    expect(onOpenPart).toHaveBeenCalledWith("yours");
    // Eight on the line, the last three of them only where the page is wide.
    expect(screen.queryByRole("button", { name: "App 8" })).toBeNull();
    unmount();

    page("yours");
    expect(await screen.findByText("App 8")).toBeTruthy();
    expect(screen.getAllByText("Signed in")).toHaveLength(9);
  });
});

describe("AppsHome ready to set up", () => {
  const onThisComputer = `On this ${osConventions().computerKind}`;
  beforeEach(() => {
    served.catalog = [figma, notion, slack, costco];
    served.fromBrowser = [
      { host: "www.figma.com", slug: "figma" },
      { host: "www.costco.com", slug: "costco" },
    ];
    served.onThisMac = [{ icon: "icon://slack-app", slug: "slack" }];
  });

  /** The rows under Ready to set up, each as its name and the line beside it. */
  async function rows() {
    await screen.findByText("Ready to set up");
    return [...document.querySelectorAll('button[aria-label^="Remove "]')].map(
      (close) => {
        const row = close.parentElement;
        const [name, line] = [...(row?.querySelectorAll("span > span") ?? [])];
        return `${name?.textContent}: ${line?.textContent}`;
      },
    );
  }

  it("lists what was found here and is not set up, each saying where, one from this computer first", async () => {
    served.apps = [connected(costco)];
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        `Slack: ${onThisComputer}`,
        "Figma: In this browser",
      ]);
    });
    expect(document.querySelector('img[src="icon://slack-app"]')).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^All \d/ })).toBeNull();
  });

  it("stops at three with the count as the way to the rest", async () => {
    served.onThisMac = [{ slug: "slack" }, { slug: "notion" }];
    const { onOpenPart } = page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        `Slack: ${onThisComputer}`,
        "Figma: In this browser",
        "Costco: In this browser",
      ]);
    });
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    expect(onOpenPart).toHaveBeenCalledWith("ready");
  });

  it("offers an AI found here as a row too", async () => {
    served.catalog = [figma, chatgpt];
    served.fromBrowser = [
      { host: "chatgpt.com", slug: "chatgpt" },
      { host: "www.figma.com", slug: "figma" },
    ];
    served.onThisMac = [{ slug: "chatgpt" }];
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        "ChatGPT: On this Mac",
        "Figma: In this browser",
      ]);
    });
  });

  it("shows no section when everything found is set up", async () => {
    served.apps = [connected(figma), connected(costco), connected(slack)];
    const { queryClient } = page();
    await waitFor(() => {
      expect(queryClient.getQueryState(["fromBrowser"])?.status).toBe(
        "success",
      );
      expect(queryClient.getQueryState(["onThisMac"])?.status).toBe("success");
    });
    expect(screen.queryByText("Ready to set up")).toBeNull();
  });

  it("opens the service's site from its name, and sets it up from Set up", async () => {
    served.fromBrowser = [{ host: "www.figma.com", slug: "figma" }];
    served.onThisMac = [];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByText("In this browser"));
    expect(onOpenApp).not.toHaveBeenCalled();
    expect(served.opened).toEqual([{ kind: "page", url: "https://figma.com" }]);
    expect(served.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(served.connect).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "figma" }),
    );
  });

  it("closes a row for good: it leaves at once and main is told which", async () => {
    page();
    await waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Slack from list" }),
    );
    await waitFor(async () => {
      expect(await rows()).toEqual([
        "Figma: In this browser",
        "Costco: In this browser",
      ]);
    });
    await waitFor(() => {
      expect(served.closeReady).toHaveBeenCalled();
    });
    expect(served.closeReady.mock.calls[0]?.[0]).toEqual({ service: "slack" });
  });

  it("leaves out what was closed on this computer", async () => {
    served.closed = ["slack", "figma"];
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual(["Costco: In this browser"]);
    });
  });

  it("lists every one on a page of its own, under where it was found", async () => {
    served.onThisMac = [{ slug: "slack" }, { slug: "notion" }];
    page("ready");
    await screen.findByText("In this browser");
    expect(
      [...document.querySelectorAll("h1, h2")].map(
        (heading) => heading.textContent,
      ),
    ).toEqual(["Ready to set up", onThisComputer, "In this browser"]);
    // Each says what it is there, where its heading already says where.
    expect(screen.getByText("Channels and messages.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Set up" })).toHaveLength(4);
  });
});

describe("AppsHome AI band", () => {
  const title = "Use ChatGPT, Claude or Grok in Instrument";
  beforeEach(() => {
    served.catalog = [figma, chatgpt, claude];
  });

  it("shows while no plan is connected, and its menu opens the AI's own page", async () => {
    served.plans = { chatgpt: false, claude: false, grok: false };
    const { onOpenApp } = page();
    expect(await screen.findByText(title)).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Set up" }), {
      button: 0,
      ctrlKey: false,
    });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "ChatGPTPlus, Pro or another paid plan",
      "ClaudePro, Max or another paid plan",
    ]);
    fireEvent.click(items[1]!);
    expect(onOpenApp).toHaveBeenCalledWith("claude");
  });

  it.each([
    ["a plan is connected", { chatgpt: false, claude: true, grok: false }],
    ["the plans have not answered yet", undefined],
  ])("is not there when %s", async (_, plans) => {
    served.plans = plans;
    page();
    await screen.findByRole("button", { name: "AI" });
    expect(screen.queryByText(title)).toBeNull();
  });

  it("is on the first page alone", async () => {
    served.plans = { chatgpt: false, claude: false, grok: false };
    page("ai");
    await screen.findByRole("heading", { level: 1, name: "AI" });
    expect(screen.queryByText(title)).toBeNull();
  });
});
