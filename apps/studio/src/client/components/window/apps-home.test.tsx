import { type CatalogEntry } from "@/client/components/window/app-website";
import { listedApp } from "@/tests/listed-app";
import { osConventions } from "@/client/lib/utils";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppsHome } from "./apps-home";

vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
const served = vi.hoisted(() => ({
  ask: vi.fn(),
  apps: [] as object[],
  catalog: [] as unknown[],
  closeReady: vi.fn(),
  dropPick: vi.fn(),
  closed: [] as string[],
  connect: vi.fn(),
  fromBrowser: [] as { host: string; slug: string }[],
  onThisMac: [] as { icon?: string; slug: string }[],
  /** What the apps installed here wait on before they answer. */
  onThisMacHeld: Promise.resolve(),
  /** What the rows' gestures opened, page or site. */
  opened: [] as unknown[],
  plans: undefined as Record<string, boolean> | undefined,
  toSetUp: [] as string[],
}));
vi.mock("@/client/rpc/client", async () => {
  const live = (key: string, read: () => unknown) => ({
    experimental_liveOptions: () => ({ queryFn: read, queryKey: [key] }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      history: { noteAppHomePage: { call: () => Promise.resolve() } },
      apps: {
        closeReadyToSetUp: {
          mutationOptions: () => ({ mutationFn: served.closeReady }),
        },
        fromBrowser: {
          queryOptions: () => ({
            queryFn: () => served.fromBrowser,
            queryKey: ["fromBrowser"],
          }),
        },
        onThisMac: {
          queryOptions: () => ({
            queryFn: async () => {
              await served.onThisMacHeld;
              return served.onThisMac;
            },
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
        },
      },
      workspace: {
        apps: {
          catalogByMeaning: {
            queryOptions: () => ({
              enabled: false,
              queryFn: () => [],
              queryKey: ["meaning"],
            }),
          },
          live: {
            list: live("list", () => ({
              apps: served.apps.map(listedApp),
              invalid: [],
              toSetUp: served.toSetUp,
            })),
          },
          dropToSetUp: {
            mutationOptions: () => ({ mutationFn: served.dropPick }),
          },
        },
      },
    }),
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
vi.mock("@/client/components/window/context", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/components/window/context")
  >()),
  useWindow: () => ({ ask: served.ask }),
}));
vi.mock(
  "@/client/components/window/use-connect-from-directory",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/client/components/window/use-connect-from-directory")
    >()),
    useConnectOnPage: () => served.connect,
  }),
);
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

const figma: CatalogEntry = {
  authMethods: [],
  category: "design",
  description: "",
  domain: "figma.com",
  icon: undefined,
  interfaces: [],
  name: "Figma",
  offeredHere: true,
  hasAccounts: true,
  offersAnotherAccount: true,
  otherWays: [],
  signInKind: "sign-in",
  slug: "figma",
  tagline: "Design files, components, and variables.",
  tier: "featured",
};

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

/**
 * One of the workspace's apps, signed in on the other computers named and
 * not on this one.
 */
function connectedElsewhere(
  entry: typeof figma,
  connectedOn: string[],
  slug = entry.slug,
) {
  return {
    authKind: "oauth",
    connectedOn,
    hasCredential: false,
    name: entry.name,
    service: entry.slug,
    slug,
    status: "needs-sign-in",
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
  served.dropPick.mockClear();
  served.closed = [];
  served.connect.mockClear();
  served.fromBrowser = [];
  served.onThisMac = [];
  served.onThisMacHeld = Promise.resolve();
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
  it("finds an app of your own no service lists by its name", async () => {
    served.apps = [monarch];
    const onOpenApp = await search("Monarch Money");
    fireEvent.click(await screen.findByRole("button", { name: /Signed in/ }));
    expect(onOpenApp).toHaveBeenCalledWith("monarch");
  });

  it("offers to connect a name nothing matches", async () => {
    await search("monarch");
    fireEvent.click(await screen.findByText("Connect “monarch”"));
    expect(served.ask).toHaveBeenCalledWith("Connect monarch", {
      from: undefined,
      isTyped: true,
    });
  });

  it("shows a service once however many accounts it has, with Open on the first", async () => {
    served.apps = [
      { ...connected(figma), account: "sam@acme.co" },
      { ...connected(figma, "figma-2"), account: "sam@example.com" },
    ];
    const onOpenApp = await search("figma");
    expect(await screen.findByText("2 accounts")).toBeTruthy();
    expect(screen.getAllByText("Figma")).toHaveLength(1);
    expect(screen.queryByText("Add another account")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Figma" }));
    expect(onOpenApp).toHaveBeenCalledWith("figma");
  });

  it("finds one account of a service by its address", async () => {
    served.apps = [
      { ...connected(figma), account: "sam@acme.co" },
      { ...connected(figma, "figma-2"), account: "sam@example.com" },
    ];
    const onOpenApp = await search("example.com");
    fireEvent.click(await screen.findByText("sam@example.com"));
    expect(onOpenApp).toHaveBeenCalledWith("figma-2");
    expect(screen.getAllByText("Figma")).toHaveLength(1);
  });

  it.each([
    {
      line: "1 of 2 needs a sign-in",
      statuses: ["connected", "needs-sign-in"],
    },
    { line: "1 of 2 isn’t connected", statuses: ["connected", "failed"] },
    { line: "Couldn’t connect", statuses: ["failed", "failed"] },
  ])(
    "says which of a service's accounts don't work: $line",
    async ({ line, statuses }) => {
      served.apps = statuses.map((status, index) => ({
        ...connected(figma, index === 0 ? "figma" : `figma-${index + 1}`),
        status,
      }));
      await search("figma");
      expect(await screen.findByText(line)).toBeTruthy();
    },
  );

  it("holds a link to the app's page from its row", async () => {
    served.apps = [connected(figma)];
    await search("figma");
    pressShortcut.mockClear();
    fireEvent.pointerDown(await screen.findByText("Figma"));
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

describe("AppsHome shelves", () => {
  beforeEach(() => {
    served.catalog = [figma, notion, slack, costco, chatgpt];
  });

  it("shows a shelf per category under its group, then a card per category", async () => {
    page();
    await screen.findByRole("button", { name: "Shopping" });
    const labels = [...document.querySelectorAll("h2, button[aria-label]")]
      .map((element) =>
        element.tagName === "BUTTON"
          ? element.getAttribute("aria-label")
          : `[${element.textContent}]`,
      )
      .filter((label) => label !== null);
    expect(labels).toMatchInlineSnapshot(`
      [
        "[Your apps]",
        "ChatGPT",
        "[Work & productivity]",
        "[Mail & messages]",
        "[Notes & docs]",
        "[Personal]",
        "[AI]",
        "[Shopping]",
        "[Business]",
        "[Design & creative]",
        "[All categories]",
        "Mail & messages",
        "Notes & docs",
        "AI",
        "Shopping",
        "Design & creative",
      ]
    `);
    // A card names its category and its most used apps.
    expect(screen.getByRole("button", { name: "Shopping" }).textContent).toBe(
      "ShoppingCostco",
    );
  });

  it("opens an app's page from its row, and an app you have from Open", async () => {
    served.apps = [
      { ...connected(figma), home: "https://www.figma.com/files" },
    ];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByText(figma.tagline));
    expect(onOpenApp).toHaveBeenCalledWith("figma");
    expect(served.opened).toEqual([]);
    onOpenApp.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Open Figma" }));
    expect(served.opened).toEqual([
      { kind: "page", url: "https://www.figma.com/files" },
    ]);
    expect(onOpenApp).not.toHaveBeenCalled();
    // Only an app you have offers to open it.
    expect(screen.queryByRole("button", { name: "Open Notion" })).toBeNull();
  });

  it("opens an app with no website of its own from Open at its page", async () => {
    const notes: typeof figma = {
      ...figma,
      category: "notes",
      domain: "apple.com",
      family: "apple",
      interfaces: [
        { bundleId: "com.apple.Notes", format: "mac-app", name: "Notes" },
      ],
      name: "Notes",
      slug: "apple-notes",
    };
    served.catalog = [notes];
    served.apps = [connected(notes)];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByRole("button", { name: "Open Notes" }));
    expect(onOpenApp).toHaveBeenCalledWith("apple-notes");
    expect(served.opened).toEqual([]);
  });

  it("stops a shelf at nine, with its count as the way to the rest", async () => {
    served.catalog = Array.from({ length: 10 }, (_, index) => ({
      ...costco,
      domain: `shop${index}.com`,
      name: `Shop ${index}`,
      slug: `shop-${index}`,
      tagline: `Shop ${index}’s orders.`,
    }));
    const { onOpenPart } = page();
    expect(await screen.findByText("Shop 8’s orders.")).toBeTruthy();
    expect(screen.queryByText("Shop 9’s orders.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All 10" }));
    expect(onOpenPart).toHaveBeenCalledWith("shopping");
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
    expect(screen.queryByText("All categories")).toBeNull();
    fireEvent.click(await screen.findByText("Orders and receipts."));
    expect(onOpenApp).toHaveBeenCalledWith("costco");
  });
});

describe("AppsHome your apps", () => {
  it("shows them, each opening its app, with no way to the rest while they all fit", async () => {
    served.apps = [connected(figma)];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByRole("button", { name: "Figma" }));
    expect(onOpenApp).toHaveBeenCalledWith("figma");
    expect(screen.queryByRole("button", { name: /^All \d/ })).toBeNull();
  });

  it("says what an app that waits on something waits for, in place of its name, and opens its page", async () => {
    served.apps = [{ ...connected(figma), status: "needs-sign-in" }];
    const { onOpenApp } = page();
    const cell = await screen.findByRole("button", {
      name: "Figma, Needs a sign-in",
    });
    expect(within(cell).getByText("Needs a sign-in")).toBeTruthy();
    expect(within(cell).queryByText("Figma")).toBeNull();
    fireEvent.click(cell);
    expect(onOpenApp).toHaveBeenCalledWith("figma");
  });

  it.each([
    { line: "Added", opens: true, record: {}, state: "added, not checked" },
    {
      line: "Needs a sign-in",
      opens: false,
      record: {
        connection: { site: { at: 1, by: "chat", state: "signed-out" } },
      },
      state: "seen signed out",
    },
    {
      line: "Sign in again",
      opens: false,
      record: { connection: { connectedAt: 1, error: "expired" } },
      state: "whose sign-in lapsed",
    },
  ])("says a web app $state is $line", async ({ line, opens, record }) => {
    served.catalog = [costco];
    served.apps = [
      {
        ...connected(costco),
        status: "needs-sign-in",
        type: "web",
        ...record,
      },
    ];
    page("yours");
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Costco" }) !== null).toBe(
      opens,
    );
  });

  it.each([
    {
      app: { status: "untested", type: "cli" },
      state: "a command never connected here",
    },
    {
      app: { status: "needs-steps", type: "mcp-local" },
      state: "a local server with a step left to do",
    },
  ])("says $state is not connected", async ({ app }) => {
    served.apps = [{ ...connected(figma), hasCredential: false, ...app }];
    page();
    expect(
      await screen.findByRole("button", { name: "Figma, Not connected" }),
    ).toBeTruthy();
  });

  // Someone signed in only to their Claude subscription found no Claude here.
  it("shows an AI whose plan is signed in among the usable apps, once, opening its page", async () => {
    served.catalog = [figma, notion, chatgpt, claude];
    served.plans = { chatgpt: true, claude: true, grok: false };
    served.apps = [
      { ...connected(notion), status: "needs-sign-in" },
      connected(figma),
      { ...connected(chatgpt), home: "https://chatgpt.com", type: "web" },
    ];
    const { onOpenApp, unmount } = page();
    await screen.findByRole("button", { name: "Claude" });
    const cells = within(
      screen.getByRole("heading", { name: "Your apps" }).closest("section")!,
    )
      .getAllByRole("button")
      .map((cell) => cell.getAttribute("aria-label"));
    expect(cells).toEqual([
      "Figma",
      "ChatGPT",
      "Claude",
      "Notion, Needs a sign-in",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Claude" }));
    expect(onOpenApp).toHaveBeenCalledWith("claude");
    expect(served.opened).toEqual([]);
    unmount();

    page("yours");
    expect(
      await screen.findByRole("button", { name: "Open Claude" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Claude")).toHaveLength(1);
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
    // Unmeasured, four apps and a pile of the other five, which opens them all too.
    expect(screen.queryByRole("button", { name: "App 4" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "5 more" }));
    expect(onOpenPart).toHaveBeenCalledTimes(2);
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

  /** The rows under Ready to set up, each as its name and the line under it. */
  async function rows() {
    await screen.findByText("Ready to set up");
    return [...document.querySelectorAll('button[aria-label^="Remove "]')].map(
      (close) => {
        const words = close
          .closest("div")
          ?.querySelector("button > span:last-child");
        const [name, line] = [...(words?.children ?? [])];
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

  it("lists nothing until every place found has answered, then all at once", async () => {
    let resolve = () => {};
    served.onThisMacHeld = new Promise<void>((done) => {
      resolve = done;
    });
    page();
    await screen.findAllByText("Figma");
    expect(screen.queryByText("Ready to set up")).toBeNull();
    resolve();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        `Slack: ${onThisComputer}`,
        "Figma: In this browser",
        "Costco: In this browser",
      ]);
    });
  });

  it("stops at five with a pile for the rest, which opens them all", async () => {
    const shops = Array.from({ length: 5 }, (_, index) => ({
      ...costco,
      domain: `shop${index}.com`,
      name: `Shop ${index}`,
      slug: `shop-${index}`,
    }));
    served.catalog = [figma, notion, slack, costco, ...shops];
    served.fromBrowser = [
      ...served.fromBrowser,
      ...shops.map(({ domain, slug }) => ({ host: domain, slug })),
    ];
    const { onOpenPart } = page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        `Slack: ${onThisComputer}`,
        "Figma: In this browser",
        "Costco: In this browser",
        "Shop 0: In this browser",
        "Shop 1: In this browser",
      ]);
    });
    expect(screen.getByText("Shop 2, Shop 3 and more")).toBeTruthy();
    fireEvent.click(screen.getByText("3 more"));
    expect(onOpenPart).toHaveBeenCalledWith("ready");
    onOpenPart.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "All 8" }));
    expect(onOpenPart).toHaveBeenCalledWith("ready");
  });

  it("lists the apps connected on another computer and not here first, each naming the computer", async () => {
    served.apps = [
      connected(costco),
      connectedElsewhere(costco, ["Mac Studio"], "costco-2"),
      connectedElsewhere(notion, ["Mac Studio"]),
      connectedElsewhere(slack, ["Mac Studio", "iMac"]),
    ];
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        "Notion: Connected on Mac Studio",
        "Slack: Connected on Mac Studio and iMac",
        "Figma: In this browser",
      ]);
    });
  });

  it("connects an app from another computer on its own page", async () => {
    served.apps = [connectedElsewhere(notion, ["Mac Studio"], "notion-work")];
    served.fromBrowser = [];
    served.onThisMac = [];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
    expect(onOpenApp).toHaveBeenCalledWith("notion-work");
    expect(served.connect).not.toHaveBeenCalled();
  });

  it("folds away from its heading", async () => {
    page();
    await waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    });
    const heading = screen.getByRole("button", { name: "Ready to set up" });
    fireEvent.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    await waitFor(async () => {
      expect(await rows()).toEqual([]);
    });
    // Open again, for the tests after this one.
    fireEvent.click(heading);
    expect(await rows()).toHaveLength(3);
  });

  it("offers an AI found here as a row too", async () => {
    served.catalog = [figma, chatgpt];
    served.fromBrowser = [
      { host: "chatgpt.com", slug: "chatgpt" },
      { host: "www.figma.com", slug: "figma" },
    ];
    served.onThisMac = [{ slug: "chatgpt" }];
    served.plans = { chatgpt: false, claude: false, grok: false };
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        "ChatGPT: On this Mac",
        "Figma: In this browser",
      ]);
    });
  });

  it("leaves out an AI whose plan is connected, which is the person's already", async () => {
    served.catalog = [figma, chatgpt];
    served.fromBrowser = [{ host: "www.figma.com", slug: "figma" }];
    served.onThisMac = [{ slug: "chatgpt" }];
    served.plans = { chatgpt: true, claude: false, grok: false };
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual(["Figma: In this browser"]);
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

  it("opens the service's page from its row, and from Set up to connect there", async () => {
    served.fromBrowser = [{ host: "www.figma.com", slug: "figma" }];
    served.onThisMac = [];
    const { onOpenApp } = page();
    fireEvent.click(await screen.findByText("In this browser"));
    expect(onOpenApp).toHaveBeenCalledWith("figma");
    expect(served.opened).toEqual([]);
    expect(served.connect).not.toHaveBeenCalled();
    onOpenApp.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(served.connect).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "figma" }),
    );
    expect(onOpenApp).toHaveBeenCalledWith("figma");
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
    expect(served.dropPick.mock.calls[0]?.[0]).toEqual({ service: "slack" });
  });

  it("lists the apps picked in setup first, and closing one only drops the pick", async () => {
    served.toSetUp = ["notion", "slack", "costco", "unlisted"];
    served.closed = ["notion"];
    served.apps = [connected(costco)];
    page();
    await waitFor(async () => {
      expect(await rows()).toEqual([
        "Notion: Docs and wikis.",
        "Slack: Channels and messages.",
        "Figma: In this browser",
      ]);
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Notion from list" }),
    );
    await waitFor(() => {
      expect(served.dropPick).toHaveBeenCalled();
    });
    expect(served.dropPick.mock.calls[0]?.[0]).toEqual({ service: "notion" });
    expect(served.closeReady).not.toHaveBeenCalled();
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
    await screen.findByText("From your Instrument browser");
    expect(
      [...document.querySelectorAll("h1, h2")].map(
        (heading) => heading.textContent,
      ),
    ).toEqual([
      "Ready to set up",
      `On your ${osConventions().computerKind}`,
      "From your Instrument browser",
    ]);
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

  it("stays in place while the plans are read again, once it has shown", async () => {
    served.plans = { chatgpt: false, claude: false, grok: false };
    const { unmount } = page();
    await screen.findByText(title);
    unmount();
    served.plans = undefined;
    page();
    expect(screen.getByText(title)).toBeTruthy();
  });

  it("is on the first page alone", async () => {
    served.plans = { chatgpt: false, claude: false, grok: false };
    page("ai");
    await screen.findByRole("heading", { level: 1, name: "AI" });
    expect(screen.queryByText(title)).toBeNull();
  });
});
