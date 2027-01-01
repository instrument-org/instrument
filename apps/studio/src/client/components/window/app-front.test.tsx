import { listedApp } from "@/tests/listed-app";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { chatHref } from "@/shared/window/window-href";
import { ChatIdSchema } from "@instrument-org/workspace/client";

import { AppFront } from "./app-front";
import { WindowContext, type WindowContextValue } from "./context";
import { type GroupTab, GroupTabContext } from "./group-tab";
import { connectsDueAtom, signInsDueAtom } from "./use-connect-from-directory";
import { signInsWaitingAtom } from "./use-sign-in-landing";
import { seedWindowTabsAtom } from "./window-tabs";

const served = vi.hoisted(() => ({
  /** What a mutation or a call answers, by its path, where that isn't nothing. */
  answers: {} as Record<string, unknown>,
  apps: [] as object[],
  commandLines: [] as object[],
  calls: [] as [string, unknown][],
  catalog: [] as unknown[],
  cloudFolders: [] as unknown[],
  extensions: [] as unknown[],
  /** The Mac apps connecting which has the person choose their folder. */
  foldersToChoose: [] as string[],
  mutations: [] as [string, unknown][],
  steps: null as unknown,
}));

// Every call the page makes answers with nothing, but the apps and the
// directory, which the test serves. Each mutation and call is noted by its path.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => {
        served.calls.push([route, input]);
        return (
          served.answers[route] ??
          (route === "workspace.apps.remove" ? {} : null)
        );
      },
      mutate: (route, input) => {
        served.mutations.push([route, input]);
        return (
          served.answers[route] ??
          (route === "workspace.apps.addConnection"
            ? { signsIn: true, slug: "gmail-2.tools" }
            : null)
        );
      },
      query: (route) => {
        switch (route) {
          case "apps.live.catalog":
          case "apps.live.catalogMarks":
            return served.catalog;
          case "workspace.apps.live.list":
            return {
              apps: served.apps.map(listedApp),
              commandLines: served.commandLines.map(listedApp),
              foldersToChoose: served.foldersToChoose,
              invalid: [],
              toSetUp: [],
            };
          case "workspace.apps.steps":
            return served.steps;
          case "workspace.permissions.cloudFolders":
            return served.cloudFolders;
          case "browserExtensions.live.list":
            return served.extensions;
          default:
            return null;
        }
      },
    },
  ),
}));

// The box is a whole composer, which wants the window's shell.
vi.mock("./app-ask", async (original) => ({
  ...(await original<typeof import("./app-ask")>()),
  AppAskBox: () => null,
}));

const gmail = {
  account: "sam@acme.co",
  authKind: "none",
  connection: { status: "connected", updatedAt: 1 },
  endpoint: "https://mail.google.com",
  hasCredential: false,
  home: "https://mail.google.com/mail/?authuser=sam@acme.co",
  keys: [],
  name: "Gmail",
  service: "gmail",
  signIn: "https://mail.google.com/mail/",
  slug: "gmail",
  status: "connected",
  type: "web",
};

const personal = {
  ...gmail,
  account: "sam.lee@gmail.com",
  connection: { status: "connected", updatedAt: 2 },
  home: "https://mail.google.com/mail/?authuser=sam.lee@gmail.com",
  slug: "gmail-2",
};

const messages = {
  asksForFolder: true,
  asksMacos: false,
  authKind: "none",
  bundled: true,
  connection: { status: "declined", updatedAt: 1 },
  credentialOrigin: "mcp-local:apple-messages",
  endpoint: "apple-messages",
  hasCredential: false,
  keys: [],
  name: "Messages",
  service: "apple-messages",
  slug: "apple-messages",
  status: "declined",
  type: "mcp-local",
};

// An account Add another account set up, not signed in to yet.
const added = {
  ...gmail,
  account: undefined,
  connection: undefined,
  home: "https://mail.google.com",
  neverConnected: true,
  signIn: "https://accounts.google.com/AddSession",
  slug: "gmail-3",
  status: "untested",
};

const PAGE_TAB = "tab-page";

function setUp(apps: object[]) {
  served.apps = apps;
  served.catalog = [
    {
      authMethods: [],
      category: "communication",
      description: "",
      domain: "mail.google.com",
      examples: [],
      interfaces: [],
      name: "Gmail",
      offersAnotherAccount: true,
      signInKind: "web",
      slug: "gmail",
      tagline: "",
      tier: "featured",
    },
  ];
  const openPage = vi.fn<WindowContextValue["openPage"]>(() => undefined);
  const showTab = vi.fn<NonNullable<WindowContextValue["showTab"]>>(() => true);
  const appWindow = new Proxy(
    { browser: {}, openPage, openScreen: vi.fn(), showTab },
    { get: (target, key) => Reflect.get(target, key) },
  ) as unknown as WindowContextValue;
  const groupTab = {
    close: vi.fn(),
    group: "g",
    id: PAGE_TAB,
    showPage: vi.fn(),
    step: vi.fn(),
    versionsOf: undefined,
  } satisfies GroupTab;
  const onToApps = vi.fn();
  const wrap = (children: ReactNode) => (
    <WindowContext.Provider value={appWindow}>
      <GroupTabContext.Provider value={groupTab}>
        {children}
      </GroupTabContext.Provider>
    </WindowContext.Provider>
  );
  return { onToApps, openPage, showTab, wrap };
}

function setApps(
  queryClient: {
    setQueryData: (key: readonly unknown[], data: unknown) => void;
  },
  apps: object[],
) {
  act(() => {
    queryClient.setQueryData(
      rpcClient.workspace.apps.live.list.experimental_liveKey(),
      {
        apps: apps.map(listedApp),
        invalid: [],
        toSetUp: [],
      },
    );
  });
}

beforeEach(() => {
  served.answers = {};
  served.calls = [];
  served.cloudFolders = [];
  served.commandLines = [];
  served.foldersToChoose = [];
  served.mutations = [];
  served.steps = null;
});

describe("a service with several accounts", () => {
  it("is one page whichever account opened it, a row each with its own Open", async () => {
    const { onToApps, openPage, wrap } = setUp([gmail, personal]);
    renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail-2" />,
      ),
    );

    expect(await screen.findByText("sam@acme.co")).toBeTruthy();
    expect(screen.getByText("sam.lee@gmail.com")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Gmail" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More for Gmail" })).toBeNull();
    const opens = screen.getAllByRole("button", { name: "Open" });
    expect(opens).toHaveLength(2);

    fireEvent.click(opens[1] as HTMLElement);
    expect(openPage).toHaveBeenCalledWith(personal.home);
  });

  it.each([true, false])(
    "offers to add another account as the directory says: %s",
    async (offers) => {
      const { onToApps, wrap } = setUp([gmail, personal]);
      Object.assign(served.catalog[0] as object, {
        offersAnotherAccount: offers,
      });
      renderWithProviders(
        wrap(
          <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />,
        ),
      );

      expect(await screen.findByText("sam.lee@gmail.com")).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Add another account" }) !== null,
      ).toBe(offers);
    },
  );

  it.each([true, false])(
    "edits an account from its row where the service has accounts: %s",
    async (hasAccounts) => {
      const trails = {
        authKind: "none",
        connection: { status: "connected", updatedAt: 1 },
        endpoint: "https://mcp.example.com/mcp",
        hasCredential: false,
        home: "https://example.com",
        name: "Example Trails",
        service: "gmail",
        slug: "gmail",
        status: "connected",
        type: "mcp",
      };
      const { onToApps, wrap } = setUp([trails]);
      Object.assign(served.catalog[0] as object, { hasAccounts });
      renderWithProviders(
        wrap(
          <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />,
        ),
      );

      await screen.findAllByRole("button", { name: "More for Example Trails" });
      expect(
        screen.queryByRole("button", { name: "Edit account" }) !== null,
      ).toBe(hasAccounts);
      expect(
        screen.queryByRole("button", { name: "Example Trails" }) !== null,
      ).toBe(hasAccounts);
    },
  );

  it("asks for a name on an account that has none, with the day it was connected where two have none", async () => {
    const day = (date: string) => new Date(`${date}T12:00:00`).getTime();
    const unnamed = (slug: string, connectedAt: number) => ({
      ...gmail,
      account: undefined,
      connection: { connectedAt, status: "connected", updatedAt: 1 },
      slug,
    });
    const second = unnamed("gmail-2", day("2020-12-12"));
    const { onToApps, wrap } = setUp([gmail, second]);
    const { queryClient } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(await screen.findByText("Unnamed account")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open" })).toHaveLength(2);
    const lineOfUnnamed = () =>
      screen.getAllByRole("button", { name: "Add name" })[0]?.parentElement
        ?.textContent;
    expect(lineOfUnnamed()).toBe("Connected · Add name");

    setApps(queryClient, [
      gmail,
      second,
      unnamed("gmail-3", day("2020-12-29")),
    ]);
    expect(await screen.findByText(/^Connected December 29/)).toBeTruthy();
    expect(lineOfUnnamed()).toMatch(/^Connected December 12.* · Add name$/);

    const [add] = screen.getAllByRole("button", { name: "Add name" });
    fireEvent.click(add as HTMLElement);
    expect(await screen.findByText("Edit account")).toBeTruthy();
  });

  it.each([
    [
      "signed out",
      {
        connection: { status: "needs-sign-in", updatedAt: 2 },
        status: "needs-sign-in",
      },
      "Signed out",
      "Sign in again",
    ],
    [
      "disconnected",
      { connection: undefined, status: "untested" },
      "Needs a sign-in",
      "Sign in",
    ],
  ])(
    "offers a sign-in in place of Open on an account that is %s",
    async (_, now, line, button) => {
      const { onToApps, wrap } = setUp([gmail, { ...personal, ...now }]);
      renderWithProviders(
        wrap(
          <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />,
        ),
      );

      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.getByRole("button", { name: button })).toBeTruthy();
      // The one account that works.
      expect(screen.getAllByRole("button", { name: "Open" })).toHaveLength(1);
    },
  );

  it("asks which account a direct connection is for", async () => {
    const offers = [{ id: "tools", kind: "sign-in" }];
    const { onToApps, wrap } = setUp([
      { ...gmail, offers },
      { ...personal, offers },
    ]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    fireEvent.keyDown(
      await screen.findByRole("button", { name: /^Add direct connection/ }),
      { key: "Enter" },
    );
    expect(served.mutations).toEqual([]);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /sam\.lee@gmail\.com$/ }),
    );
    await waitFor(() => {
      expect(served.mutations).toEqual([
        ["workspace.apps.addConnection", { id: "tools", slug: "gmail-2" }],
      ]);
    });
  });

  it("opens an account's menu on a right-click of its row", async () => {
    const { onToApps, wrap } = setUp([gmail, personal]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    fireEvent.contextMenu(await screen.findByText("sam@acme.co"));

    expect(
      await screen.findByRole("menuitem", { name: "Remove…" }),
    ).toBeTruthy();
  });

  it("keeps Open in the head with one account", async () => {
    const { onToApps, wrap } = setUp([gmail]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(
      await screen.findByRole("button", { name: "Open Gmail" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
  });

  it("stays on the page when the account it was opened for is removed", async () => {
    const { onToApps, wrap } = setUp([gmail, personal]);
    const onToAccount = vi.fn();
    const { queryClient } = renderWithProviders(
      wrap(
        <AppFront
          onToAccount={onToAccount}
          onToApps={onToApps}
          reportsScreen={false}
          slug="gmail-2"
        />,
      ),
    );
    expect(await screen.findByText("sam.lee@gmail.com")).toBeTruthy();

    setApps(queryClient, [gmail]);

    await waitFor(() => {
      expect(screen.queryByText("sam.lee@gmail.com")).toBeNull();
    });
    expect(screen.getByRole("heading", { name: "Gmail" })).toBeTruthy();
    expect(screen.queryByText("No app called “gmail-2”.")).toBeNull();
    expect(onToApps).not.toHaveBeenCalled();
    // Its address moves to the account left, which the tab is titled by.
    expect(onToAccount).toHaveBeenCalledWith("gmail");
  });
});

describe("a direct connection with the service's site beside it", () => {
  const direct = {
    ...gmail,
    account: "sam@acme.co",
    authKind: "oauth",
    endpoint: "https://mcp.example.com/gmail",
    type: "mcp",
  };
  const withSite = {
    ...direct,
    connection: {
      ...direct.connection,
      site: { at: 2, by: "person", state: "signed-in" },
    },
  };
  const other = {
    ...direct,
    account: "sam.lee@gmail.com",
    home: personal.home,
    slug: "gmail-2",
  };
  const show = (apps: object[]) => {
    const { onToApps, openPage, wrap } = setUp(apps);
    const { queryClient, store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    return { openPage, queryClient, store };
  };
  const offer = () =>
    screen.findByRole("button", { name: /^Sign in to the website/ });

  it("reads as connected, with the site opened from the menu and offered at the foot", async () => {
    const { openPage } = show([direct]);

    expect((await offer()).textContent).toBe(
      "Sign in to the websiteOptional, to open Gmail in Instrument",
    );
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Gmail" })).toBeNull();

    fireEvent.keyDown(screen.getByRole("button", { name: "More for Gmail" }), {
      key: "Enter",
    });
    await screen.findByRole("menuitem", { name: "Open Gmail" });
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Open Gmail", "Check Connection", "Remove…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open Gmail" }));
    expect(openPage).toHaveBeenCalledWith(direct.home);
  });

  it("opens the site beside the page from the offer", async () => {
    const { openPage } = show([direct]);

    fireEvent.click(await offer());
    expect(openPage).toHaveBeenCalledWith(direct.home, {
      from: { kind: "besideTab", tab: PAGE_TAB },
    });
  });

  it("waits on the row while the site is signed in to, until Cancel", async () => {
    const { store } = show([direct]);
    await offer();
    act(() => {
      store.set(seedWindowTabsAtom, {
        activeByGroup: { g: "tab-site" },
        groups: {},
        tabs: [
          {
            group: "g",
            id: "tab-site",
            kind: "page",
            openedAt: 1,
            signIn: { slug: "gmail" },
          },
        ],
      });
    });

    expect(
      await screen.findByText("Sign in on the Gmail page that opened"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /^Sign in to the website/ }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await offer()).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });

  it("has Open in the head once the site is signed in to", async () => {
    const { queryClient } = show([direct]);
    await offer();

    setApps(queryClient, [withSite]);

    expect(
      await screen.findByRole("button", { name: "Open Gmail" }),
    ).toBeTruthy();
    expect(screen.getByText("Direct connection and website")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /^Sign in to the website/ }),
    ).toBeNull();
  });

  it("opens only the account signed in to the site, and names the other in the offer", async () => {
    const { openPage } = show([withSite, other]);

    expect((await offer()).textContent).toBe(
      "Sign in to the websiteFor sam.lee@gmail.com",
    );
    const opens = screen.getAllByRole("button", { name: "Open" });
    expect(opens).toHaveLength(1);
    fireEvent.click(opens[0] as HTMLElement);
    expect(openPage).toHaveBeenCalledWith(withSite.home);
  });

  it("asks which account's site, with several to sign in to", async () => {
    const { openPage } = show([direct, other]);

    fireEvent.keyDown(await offer(), { key: "Enter" });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /sam\.lee@gmail\.com$/ }),
    );
    expect(openPage).toHaveBeenCalledWith(other.home, {
      from: { kind: "besideTab", tab: PAGE_TAB },
    });
  });

  it("offers no site while the direct connection is signed out", async () => {
    show([
      {
        ...direct,
        connection: { status: "needs-sign-in", updatedAt: 1 },
        status: "needs-sign-in",
      },
      { ...withSite, slug: "gmail-2", account: other.account },
    ]);

    expect(await screen.findByText("Signed out")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /^Sign in to the website/ }),
    ).toBeNull();
  });
});

describe("a service's command line", () => {
  const commandLine = {
    ...gmail,
    account: undefined,
    command: "gmail",
    connection: { account: "sam", status: "connected", updatedAt: 3 },
    givesSignIn: true,
    slug: "gmail-cli",
    type: "cli",
  };

  it("is a row beside the one account, which disconnects it alone", async () => {
    const { onToApps, wrap } = setUp([gmail]);
    served.commandLines = [commandLine];
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(
      await screen.findByText(/^gmail · Signed in as sam on/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Gmail" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => {
      expect(served.mutations).toEqual([
        ["workspace.apps.disconnect", { slug: "gmail-cli" }],
      ]);
    });
  });

  it("is what the page stands on when opened as the service", async () => {
    const { onToApps, wrap } = setUp([commandLine]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    expect(await screen.findByText("Command line")).toBeTruthy();
    expect(screen.queryByText("Connect Gmail")).toBeNull();
  });

  it("is what the page stands on alone, and the service is offered again once it goes", async () => {
    const { onToApps, wrap } = setUp([commandLine]);
    const { queryClient } = renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail-cli" />,
      ),
    );
    expect(await screen.findByText("Command line")).toBeTruthy();
    expect(screen.queryByText("Connect Gmail")).toBeNull();

    act(() => {
      const list: readonly unknown[] =
        rpcClient.workspace.apps.live.list.experimental_liveKey();
      queryClient.setQueryData(list, {
        apps: [],
        commandLines: [
          listedApp({
            ...commandLine,
            connection: undefined,
            status: "untested",
          }),
        ],
        invalid: [],
        toSetUp: [],
      });
    });
    expect(await screen.findByText("Connect Gmail")).toBeTruthy();
    expect(screen.queryByText("Command line")).toBeNull();
  });
});

describe("adding an account", () => {
  it("draws the new account as a placeholder and starts its sign-in beside the page", async () => {
    const { onToApps, openPage, showTab, wrap } = setUp([gmail, added]);
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    act(() => {
      store.set(signInsDueAtom, new Map([["gmail-3", "external"]]));
    });

    expect(await screen.findByText("New account")).toBeTruthy();
    await waitFor(() => {
      expect(openPage).toHaveBeenCalledWith(added.signIn, {
        from: { kind: "besideTab", tab: PAGE_TAB },
      });
    });
    expect(openPage).toHaveBeenCalledTimes(1);
    expect(showTab).not.toHaveBeenCalled();
    expect(store.get(signInsDueAtom).has("gmail-3")).toBe(false);
    // One account so far: the head still opens it.
    expect(screen.getByRole("button", { name: "Open Gmail" })).toBeTruthy();
  });

  it("starts its sign-in right after the page where a chat is up across from it", async () => {
    const { onToApps, openPage, wrap } = setUp([gmail, added]);
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    act(() => {
      store.set(seedWindowTabsAtom, {
        activeByGroup: { g: PAGE_TAB },
        besideByGroup: { g: "tab-chat" },
        groups: {},
        tabs: [
          { group: "g", href: "/apps/gmail", id: PAGE_TAB, kind: "screen" },
          {
            group: "g",
            href: chatHref(ChatIdSchema.parse("2026-10-01-roofer")),
            id: "tab-chat",
            kind: "screen",
            side: 1,
          },
        ],
      });
      store.set(signInsDueAtom, new Map([["gmail-3", "external"]]));
    });

    await waitFor(() => {
      expect(openPage).toHaveBeenCalledWith(added.signIn, {
        from: { kind: "tab", tab: PAGE_TAB },
        gesture: "newTab",
      });
    });
  });

  it("has one Cancel while a sign-in in the person's browser waits, and leaves the others' lines alone", async () => {
    const { onToApps, wrap } = setUp([
      gmail,
      {
        ...personal,
        account: undefined,
        connection: { connectedAt: 1, status: "connected", updatedAt: 1 },
      },
      { ...added, authKind: "oauth", status: "needs-sign-in", type: "mcp" },
    ]);
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    expect(await screen.findByText("New account")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    act(() => {
      store.set(
        signInsWaitingAtom,
        new Map([
          ["gmail-3", { from: undefined, inChat: false, where: "external" }],
        ]),
      );
    });
    expect(await screen.findByText(/^Finish signing in with/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    // One account with no name, so no day is needed to tell it from another.
    expect(
      screen.getByRole("button", { name: "Add name" }).parentElement
        ?.textContent,
    ).toBe("Connected · Add name");
  });

  it("takes the new account away on Cancel, leaving the page", async () => {
    const { onToApps, wrap } = setUp([gmail, added]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(served.calls).toContainEqual([
        "workspace.apps.remove",
        { slug: "gmail-3" },
      ]);
    });
    expect(onToApps).not.toHaveBeenCalled();
  });

  it("offers Done on the row while its sign-in waits, and after its sign-in page is closed", async () => {
    const { onToApps, wrap } = setUp([gmail, added]);
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    const seedTabs = (signIn: { slug: string } | undefined) => {
      act(() => {
        store.set(seedWindowTabsAtom, {
          activeByGroup: { g: "tab-sign-in" },
          groups: {},
          tabs: [
            {
              group: "g",
              id: "tab-sign-in",
              kind: "page",
              openedAt: 1,
              ...(signIn && { signIn }),
            },
          ],
        });
      });
    };
    const row = async () =>
      (await screen.findByText("New account")).parentElement?.parentElement
        ?.textContent;

    seedTabs({ slug: "gmail-3" });
    expect(await row()).toBe(
      "New accountSign in on the Gmail page that openedCancelDone",
    );

    // The sign-in page closed: its tab's mark goes with it.
    seedTabs(undefined);
    expect(await row()).toBe(
      "New accountSigned in? Press Done.CancelSign inDone",
    );
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(served.mutations).toContainEqual([
        "apps.markWebSignedIn",
        { slug: "gmail-3" },
      ]);
    });
  });
});

describe("another way into a connected service", () => {
  const desktop = {
    ...added,
    endpoint: "http://127.0.0.1:3845/mcp",
    home: undefined,
    name: "Gmail desktop app",
    signIn: undefined,
    slug: "gmail-desktop",
    type: "mcp",
  };

  it("goes by its own name and connects by a check, with no sign-in", async () => {
    const { onToApps, wrap } = setUp([gmail, desktop]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(await screen.findByText("Gmail desktop app")).toBeTruthy();
    expect(screen.queryByText("New account")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(served.mutations).toContainEqual([
        "workspace.apps.test",
        { slug: "gmail-desktop" },
      ]);
    });
  });

  it("asks for the step it waits on", async () => {
    served.steps = [{ index: 0, state: "next", text: "Turn on its server." }];
    const { onToApps, wrap } = setUp([
      gmail,
      { ...desktop, status: "needs-steps" },
    ]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(await screen.findByText("Turn on its server.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });
});

describe("a signed-out account with a sign-in due", () => {
  // Remove disconnects before it removes, and for that moment the account
  // reads `untested`: a due left standing would start then, taking the
  // window to the newest Gmail tab of any group.
  it("starts it from its row once, and nothing more as Remove takes it away", async () => {
    const second = {
      ...personal,
      connection: { status: "needs-sign-in", updatedAt: 2 },
      status: "needs-sign-in",
    };
    const { onToApps, openPage, showTab, wrap } = setUp([gmail, second]);
    const { queryClient, store } = renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail-2" />,
      ),
    );
    act(() => {
      store.set(signInsDueAtom, new Map([["gmail-2", "external"]]));
    });
    expect(await screen.findByText("sam.lee@gmail.com")).toBeTruthy();
    await waitFor(() => {
      expect(openPage).toHaveBeenCalledTimes(1);
    });
    expect(store.get(signInsDueAtom).has("gmail-2")).toBe(false);

    // Disconnected, the first half of Remove: no connection record left.
    const { connection: _gone, ...disconnected } = second;
    setApps(queryClient, [gmail, { ...disconnected, status: "untested" }]);
    await waitFor(() => {
      expect(screen.queryByText("sam.lee@gmail.com")).toBeNull();
    });

    expect(openPage).toHaveBeenCalledTimes(1);
    expect(showTab).not.toHaveBeenCalled();
  });
});

describe("a service with a folder on this computer", () => {
  const folder = {
    level: "ask",
    name: "Gmail",
    path: "/home/sam/Gmail",
    service: "gmail",
  };
  const changes = () =>
    served.calls.filter(([route]) =>
      ["workspace.apps.setUp", "workspace.permissions.setFolder"].includes(
        route,
      ),
    );

  it("offers the folder first, and Allow adds the app with no sign-in", async () => {
    const { onToApps, wrap } = setUp([]);
    served.cloudFolders = [folder, { ...folder, service: "other" }];
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(await screen.findByText(/^Use the Gmail folder on/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Use the website/ }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => {
      expect(changes()).toEqual([
        [
          "workspace.permissions.setFolder",
          { level: "allow", path: folder.path },
        ],
        ["workspace.apps.setUp", { add: true, slug: "gmail", way: "site" }],
      ]);
    });
  });

  it("waits for the choice when a Connect pressed elsewhere opened it", async () => {
    const { onToApps, wrap } = setUp([]);
    served.cloudFolders = [folder];
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(await screen.findByText(/^Use the Gmail folder on/)).toBeTruthy();
    act(() => {
      store.set(connectsDueAtom, new Map([["gmail", { another: false }]]));
    });
    await waitFor(() => {
      expect(store.get(connectsDueAtom).size).toBe(0);
    });
    expect(changes()).toEqual([]);
  });

  it.each([
    ["allow", false],
    ["ask", true],
  ])(
    "leads with signing in to a site never signed in to only while the folder is not allowed: %s",
    async (level, asksToSignIn) => {
      const { onToApps, wrap } = setUp([
        { ...gmail, connection: undefined, status: "untested" },
      ]);
      served.cloudFolders = [{ ...folder, level }];
      renderWithProviders(
        wrap(
          <AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />,
        ),
      );

      expect(await screen.findByText("Gmail folder")).toBeTruthy();
      expect(screen.queryByText("Sign in to Gmail") !== null).toBe(
        asksToSignIn,
      );
      expect(screen.queryByText("Website") !== null).toBe(!asksToSignIn);
    },
  );

  it("turns the folder off from the page of an app that uses it", async () => {
    const { onToApps, wrap } = setUp([gmail]);
    served.cloudFolders = [{ ...folder, level: "allow" }];
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    await waitFor(() => {
      expect(changes()).toEqual([
        [
          "workspace.permissions.setFolder",
          { level: "ask", path: folder.path },
        ],
      ]);
    });
  });
});

describe("a service not yet connected", () => {
  it("says what it is and what to ask it in full", async () => {
    const { onToApps, wrap } = setUp([]);
    Object.assign(served.catalog[0] as object, {
      examples: ["What did my team send me today?"],
      tagline: "Mail, threads, labels, and drafts.",
    });
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    expect(
      await screen.findByText("Mail, threads, labels, and drafts."),
    ).toBeTruthy();
    expect(screen.getByText("Try asking")).toBeTruthy();
    expect(screen.getByText("What did my team send me today?")).toBeTruthy();
  });

  it("connects once when a Connect pressed elsewhere opened it", async () => {
    const { onToApps, wrap } = setUp([]);
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    await screen.findByText("Connect Gmail");
    act(() => {
      store.set(connectsDueAtom, new Map([["gmail", { another: false }]]));
    });
    await waitFor(() => {
      expect(
        served.calls.filter(([path]) => path === "workspace.apps.setUp"),
      ).toEqual([["workspace.apps.setUp", { slug: "gmail" }]]);
    });
    expect(store.get(connectsDueAtom).size).toBe(0);
  });

  it("says another folder was chosen as it was set up", async () => {
    const said = vi.spyOn(toast, "error").mockReturnValue("");
    served.answers["workspace.apps.setUp"] = {
      kind: "set-up",
      otherFolder: true,
      signsIn: false,
      slug: "gmail",
    };
    const { onToApps, wrap } = setUp([]);
    const { store } = renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );
    await screen.findByText("Connect Gmail");
    act(() => {
      store.set(connectsDueAtom, new Map([["gmail", { another: false }]]));
    });
    await waitFor(() => {
      expect(said.mock.calls.map(([title]) => title)).toEqual([
        "Couldn’t connect Gmail",
      ]);
    });
    said.mockRestore();
  });
});

describe("a service reached by a server on this computer, not yet connected", () => {
  const stopwatch = {
    authMethods: [],
    category: "tasks",
    description: "",
    domain: "stopwatch.example",
    examples: [],
    interfaces: [],
    name: "Stopwatch",
    slug: "stopwatch",
    tagline: "",
    tier: "listed",
  };
  const setUps = () =>
    served.calls.filter(([path]) => path === "workspace.apps.setUp");

  function render(entry: object) {
    const { onToApps, wrap } = setUp([]);
    served.catalog = [entry];
    return renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="stopwatch" />,
      ),
    );
  }

  it.each([
    [
      "the server inside its app",
      { inApp: true, runs: "the server that comes with Stopwatch" },
      /^Instrument will run the server that comes with Stopwatch on this /,
    ],
    [
      "a package to install",
      { inApp: false, runs: "the npm package stopwatch-mcp" },
      /^Instrument will install and run the npm package stopwatch-mcp on this /,
    ],
  ])(
    "says its Connect runs %s, and sends what it said as the go-ahead",
    async (_server, localServer, line) => {
      render({ ...stopwatch, localServer });

      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.getByText("Connect Stopwatch")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await waitFor(() => {
        expect(setUps()).toEqual([
          [
            "workspace.apps.setUp",
            { allowedToRun: localServer.runs, slug: "stopwatch" },
          ],
        ]);
      });
    },
  );

  it("sends no go-ahead from a Connect pressed elsewhere, which said nothing of what runs", async () => {
    const { store } = render({
      ...stopwatch,
      localServer: {
        inApp: true,
        runs: "the server that comes with Stopwatch",
      },
    });
    await screen.findByText("Connect Stopwatch");
    act(() => {
      store.set(connectsDueAtom, new Map([["stopwatch", { another: false }]]));
    });
    await waitFor(() => {
      expect(setUps()).toEqual([
        ["workspace.apps.setUp", { slug: "stopwatch" }],
      ]);
    });
  });

  it("offers its site before it is set up, unless it is reached only through an app on this computer", async () => {
    const first = render(stopwatch);
    expect(
      await screen.findByRole("button", { name: "Open Stopwatch" }),
    ).toBeTruthy();
    first.unmount();

    render({ ...stopwatch, desktopAppOnly: true });
    await screen.findByText("Connect Stopwatch");
    expect(screen.queryByRole("button", { name: "Open Stopwatch" })).toBeNull();
  });

  it("sends no go-ahead for a service with nothing to run here", async () => {
    render(stopwatch);

    expect(
      await screen.findByText("Use Stopwatch in your chats."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(setUps()).toEqual([
        ["workspace.apps.setUp", { slug: "stopwatch" }],
      ]);
    });
  });
});

describe("a Mac app waiting on macOS", () => {
  it.each([
    [["apple-messages"], "Your Mac will ask you to confirm the folder."],
    [[], "Use Messages in your chats."],
  ])(
    "says before it is set up whether its folder is to choose: %j",
    async (foldersToChoose, line) => {
      const { onToApps, wrap } = setUp([]);
      served.foldersToChoose = foldersToChoose;
      served.catalog = [
        {
          authMethods: [],
          category: "communication",
          description: "",
          examples: [],
          family: "apple",
          interfaces: [{ bundleId: "com.apple.MobileSMS", format: "mac-app" }],
          name: "Messages",
          slug: "apple-messages",
          tagline: "",
          tier: "featured",
        },
      ];
      renderWithProviders(
        wrap(
          <AppFront
            onToApps={onToApps}
            reportsScreen={false}
            slug="apple-messages"
          />,
        ),
      );
      expect(await screen.findByText(line)).toBeTruthy();
    },
  );

  it("is still to connect, with nothing to sign in to", async () => {
    const { onToApps, wrap } = setUp([
      {
        asksMacos: true,
        authKind: "none",
        bundled: true,
        connection: {
          error: "Connecting tally needs the user's go-ahead.",
          status: "needs-approval",
          updatedAt: 1,
        },
        endpoint: "tally",
        hasCredential: false,
        keys: [],
        name: "Tally",
        neverConnected: true,
        service: "tally",
        slug: "tally",
        status: "needs-approval",
        type: "mcp-local",
      },
    ]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="tally" />),
    );

    expect(await screen.findByText("Connect Tally")).toBeTruthy();
  });

  it("names the permission macOS refused and where to turn it on", async () => {
    const { onToApps, wrap } = setUp([
      {
        asksMacos: true,
        authKind: "none",
        bundled: true,
        connection: {
          error: "Instrument needs permission to control Notes.",
          status: "failed",
          updatedAt: 1,
        },
        endpoint: "notes",
        hasCredential: false,
        keys: [],
        name: "Notes",
        service: "notes",
        slug: "notes",
        status: "failed",
        type: "mcp-local",
      },
    ]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="notes" />),
    );

    expect(
      await screen.findByText("Instrument needs permission to control Notes"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Turn on Notes under Instrument in System Settings › Privacy & Security › Automation, then try again.",
      ),
    ).toBeTruthy();
  });

  // Reading Messages needs no permission to control it.
  it.each([
    [
      "needs-approval",
      true,
      "Connect Messages",
      "Your Mac will ask you to confirm the folder.",
    ],
    [
      "needs-approval",
      false,
      "Connect Messages",
      "Use Messages in your chats.",
    ],
    ["failed", false, "Messages didn’t connect", "Try connecting it again."],
  ] as const)(
    "asks for no permission in System Settings for Messages: %s, its folder closed %s",
    async (status, asksForFolder, title, line) => {
      const { onToApps, wrap } = setUp([
        {
          asksForFolder,
          asksMacos: false,
          authKind: "none",
          bundled: true,
          connection: { status, updatedAt: 1 },
          endpoint: "apple-messages",
          hasCredential: false,
          keys: [],
          name: "Messages",
          service: "apple-messages",
          slug: "apple-messages",
          status,
          type: "mcp-local",
        },
      ]);
      renderWithProviders(
        wrap(
          <AppFront
            onToApps={onToApps}
            reportsScreen={false}
            slug="apple-messages"
          />,
        ),
      );
      expect(await screen.findByText(title)).toBeTruthy();
      expect(screen.getByText(line)).toBeTruthy();
      expect(screen.queryByText("Open System Settings")).toBeNull();
    },
  );

  it("connects one skipped on a chat's card when Connect is pressed", async () => {
    const { onToApps, wrap } = setUp([messages]);
    renderWithProviders(
      wrap(
        <AppFront
          onToApps={onToApps}
          reportsScreen={false}
          slug="apple-messages"
        />,
      ),
    );
    served.mutations = [];
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(served.mutations.map(([route]) => route)).toEqual([
        "workspace.apps.allow",
      ]);
    });
  });

  it.each([
    ["another folder was chosen", { otherFolder: true }, 1],
    ["the panel was canceled", {}, 0],
  ])("says why it didn't connect only when %s", async (_how, more, toasts) => {
    const said = vi.spyOn(toast, "error").mockReturnValue("");
    served.answers["workspace.apps.allow"] = {
      checks: [],
      ...more,
      passed: false,
      slug: "apple-messages",
    };
    const { onToApps, wrap } = setUp([messages]);
    renderWithProviders(
      wrap(
        <AppFront
          onToApps={onToApps}
          reportsScreen={false}
          slug="apple-messages"
        />,
      ),
    );
    const button = await screen.findByRole("button", { name: "Connect" });
    fireEvent.click(button);
    await waitFor(() => {
      expect(served.mutations).toHaveLength(1);
      expect(button).toHaveProperty("disabled", false);
    });
    expect(said.mock.calls.map(([title]) => title)).toEqual(
      Array.from({ length: toasts }, () => "Couldn’t connect Messages"),
    );
    said.mockRestore();
  });
});

describe("a service added as a Chrome extension", () => {
  const STORE_ID = "aeblfdkhhhdcdjpifhhbdiojplfjncoa";
  const extension = {
    connection: null,
    description: "",
    desktopApp: {
      help: "https://support.1password.com/additional-browsers/",
      name: "1Password",
    },
    enabled: true,
    icon: null,
    id: STORE_ID,
    name: "1Password – Password Manager",
    notWorking: null,
    optionsPage: null,
    pinned: true,
    stepsCardUp: false,
    unsupported: [],
    update: null,
    version: "8.12.48",
    withoutDesktopApp: false,
  };

  function setUpPasswords(extensions: unknown[]) {
    const set = setUp([]);
    served.extensions = extensions;
    served.catalog = [
      {
        authMethods: [],
        category: "passwords",
        description: "",
        domain: "1password.com",
        examples: ["Never offered"],
        extension: { desktopApp: true, storeId: STORE_ID },
        interfaces: [
          {
            desktopApp: true,
            format: "extension",
            name: "Chrome extension",
            storeId: STORE_ID,
          },
        ],
        name: "1Password",
        slug: "1password",
        tagline: "Passwords, passkeys and cards, filled on any site.",
        tier: "listed",
      },
    ];
    return set;
  }

  /** What the page says and offers, in order: its lines (a card's or a row's under its title) and its buttons. */
  function pageWords(container: HTMLElement) {
    return [...container.querySelectorAll("h1, p, p + div, button")]
      .map((element) =>
        element.tagName === "BUTTON"
          ? `[${element.getAttribute("aria-label") ?? element.textContent}]`
          : element.textContent,
      )
      .filter(Boolean);
  }

  const STATES: [string, unknown[]][] = [
    ["not added", []],
    [
      "added, its desktop app refusing this browser",
      [{ ...extension, connection: "refused" }],
    ],
    [
      "added and its desktop app connected",
      [{ ...extension, connection: "connected" }],
    ],
    [
      "used without its desktop app",
      [
        {
          ...extension,
          connection: "refused" as const,
          withoutDesktopApp: true,
        },
      ],
    ],
    [
      "added with no desktop app",
      [{ ...extension, connection: null, desktopApp: null }],
    ],
    ["turned off", [{ ...extension, desktopApp: null, enabled: false }]],
  ];

  /** The page as one state of the extension draws it, with no box or requests. */
  async function drawn(extensions: unknown[]) {
    const { onToApps, wrap } = setUpPasswords(extensions);
    const { container, unmount } = renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="1password" />,
      ),
    );
    await screen.findByText("Chats can’t open your vault.");
    const words = pageWords(container);
    unmount();
    return words;
  }

  it("says where the extension stands in each state", async () => {
    const pages: Record<string, unknown> = {};
    for (const [state, extensions] of STATES) {
      pages[state] = await drawn(extensions);
    }
    expect(pages).toMatchInlineSnapshot(`
      {
        "added and its desktop app connected": [
          "1Password",
          "Browser extension · 1password.com",
          "[Open 1Password]",
          "Passwords, passkeys and cards, filled on any site.",
          "1PasswordFills passwords in this browser",
          "1Password",
          "Fills passwords in this browser",
          "[More for 1Password]",
          "Chats can’t open your vault.",
        ],
        "added with no desktop app": [
          "1Password",
          "Browser extension · 1password.com",
          "Passwords, passkeys and cards, filled on any site.",
          "1PasswordFills passwords in this browser",
          "1Password",
          "Fills passwords in this browser",
          "[More for 1Password]",
          "Chats can’t open your vault.",
        ],
        "added, its desktop app refusing this browser": [
          "1Password",
          "Browser extension · 1password.com",
          "Passwords, passkeys and cards, filled on any site.",
          "Connect the 1Password appFill passwords from the 1Password app without signing in again.Sign in insteadConnect",
          "Connect the 1Password app",
          "Fill passwords from the 1Password app without signing in again.",
          "[Sign in instead]",
          "[Connect]",
          "Chats can’t open your vault.",
        ],
        "not added": [
          "1Password",
          "Browser extension · 1password.com",
          "Passwords, passkeys and cards, filled on any site.",
          "Add 1Password to this browserFill your passwords on any site in Instrument’s browser.Add extension",
          "Add 1Password to this browser",
          "Fill your passwords on any site in Instrument’s browser.",
          "[Add extension]",
          "Chats can’t open your vault.",
        ],
        "turned off": [
          "1Password",
          "Browser extension · 1password.com",
          "Passwords, passkeys and cards, filled on any site.",
          "1PasswordTurned off",
          "1Password",
          "Turned off",
          "[More for 1Password]",
          "Chats can’t open your vault.",
        ],
        "used without its desktop app": [
          "1Password",
          "Browser extension · 1password.com",
          "[Open 1Password]",
          "Passwords, passkeys and cards, filled on any site.",
          "1PasswordFills passwords in this browser",
          "1Password",
          "Fills passwords in this browser",
          "[More for 1Password]",
          "Chats can’t open your vault.",
        ],
      }
    `);
  });

  it("opens the extension's store page in a new tab", async () => {
    const { onToApps, openPage, wrap } = setUpPasswords([]);
    renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="1password" />,
      ),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add extension" }),
    );
    expect(openPage).toHaveBeenCalledWith(
      `https://chromewebstore.google.com/detail/${STORE_ID}`,
      { gesture: "newTab" },
    );
  });

  it("connects the desktop app and waits on it", async () => {
    const { onToApps, wrap } = setUpPasswords([
      { ...extension, connection: "refused" },
    ]);
    renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="1password" />,
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    expect(await screen.findByText("Finish in 1Password")).toBeTruthy();
    expect(served.mutations).toEqual([
      ["browserExtensions.openDesktopApp", { id: STORE_ID }],
    ]);
  });

  it("offers Connect again once the card of steps has closed", async () => {
    const refused = { ...extension, connection: "refused" as const };
    const { onToApps, wrap } = setUpPasswords([refused]);
    const { queryClient } = renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="1password" />,
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    act(() => {
      queryClient.setQueryData(
        rpcClient.browserExtensions.live.list.experimental_liveKey(),
        [{ ...refused, stepsCardUp: true }],
      );
    });
    expect(await screen.findByText("Finish in 1Password")).toBeTruthy();
    act(() => {
      queryClient.setQueryData(
        rpcClient.browserExtensions.live.list.experimental_liveKey(),
        [refused],
      );
    });
    expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
    expect(screen.queryByText("Finish in 1Password")).toBeNull();
  });

  it("closes the card of steps on Cancel", async () => {
    const { onToApps, wrap } = setUpPasswords([
      { ...extension, connection: "refused" as const, stepsCardUp: true },
    ]);
    renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="1password" />,
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(served.mutations).toEqual([
        ["browserExtensions.closeDesktopAppSteps", { id: STORE_ID }],
      ]);
    });
  });
});

describe("a service offering its Chrome extension beside its way in", () => {
  const STORE_ID = "kbfnbcaeplbcioakkpcpgfkobkghlhen";
  const extension = {
    connection: null,
    description: "",
    desktopApp: null,
    enabled: true,
    icon: null,
    id: STORE_ID,
    name: "Grammarly: AI Writing Assistant",
    notWorking: null,
    optionsPage: null,
    pinned: true,
    stepsCardUp: false,
    unsupported: [],
    update: null,
    version: "14.1353.0",
    withoutDesktopApp: false,
  };
  const grammarly = {
    ...gmail,
    account: undefined,
    endpoint: "https://www.grammarly.com",
    home: "https://www.grammarly.com",
    name: "Grammarly",
    service: "grammarly",
    signIn: "https://www.grammarly.com/signin",
    slug: "grammarly",
  };

  function setUpWriting(apps: object[], extensions: unknown[]) {
    const set = setUp(apps);
    served.extensions = extensions;
    served.catalog = [
      {
        authMethods: [],
        browserExtension: {
          description: "Get writing suggestions as you type on any site.",
          storeId: STORE_ID,
        },
        category: "notes",
        description: "",
        domain: "grammarly.com",
        examples: ["How was my writing this week?"],
        home: "https://www.grammarly.com",
        interfaces: [],
        name: "Grammarly",
        signInKind: "web",
        slug: "grammarly",
        tagline: "Documents, suggestions, and writing stats.",
        tier: "listed",
      },
    ];
    return set;
  }

  /** The page's text, and the extension's section as its lines and buttons. */
  async function section(apps: object[], extensions: unknown[]) {
    const { onToApps, wrap } = setUpWriting(apps, extensions);
    const { container, unmount } = renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="grammarly" />,
      ),
    );
    const head = await screen.findByText("Browser extension");
    const words = [
      ...(head.closest("section")?.querySelectorAll("p, p + div, button") ??
        []),
    ].map((element) =>
      element.tagName === "BUTTON"
        ? `[${element.getAttribute("aria-label") ?? element.textContent}]`
        : element.textContent,
    );
    const page = container.textContent;
    unmount();
    return { page, words };
  }

  it("keeps the sign-in card and requests, and adds the extension's row", async () => {
    const { page, words } = await section([], []);
    expect(page).toContain("Connect Grammarly");
    expect(page).toContain("Try asking");
    expect(page).not.toContain("vault");
    expect(words).toMatchInlineSnapshot(`
      [
        "Grammarly extension",
        "Get writing suggestions as you type on any site.",
        "[Add extension]",
      ]
    `);
  });

  it.each([
    ["added", [extension], "Added to this browser"],
    ["turned off", [{ ...extension, enabled: false }], "Turned off"],
  ])("says the extension is %s, with its menu", async (_, extensions, line) => {
    expect((await section([], extensions)).words).toEqual([
      "Grammarly extension",
      line,
      `[More for ${extension.name}]`,
    ]);
  });

  it("offers the extension on the page of a connected app too", async () => {
    const { page, words } = await section([grammarly], []);
    expect(page).not.toContain("Connect Grammarly");
    expect(words).toContain("[Add extension]");
  });

  it("opens the extension's store page in a new tab", async () => {
    const { onToApps, openPage, wrap } = setUpWriting([], []);
    renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="grammarly" />,
      ),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add extension" }),
    );
    expect(openPage).toHaveBeenCalledWith(
      `https://chromewebstore.google.com/detail/${STORE_ID}`,
      { gesture: "newTab" },
    );
  });
});

describe("a service that takes a key as well as a sign-in", () => {
  const github = {
    authKind: "oauth",
    connection: { status: "needs-sign-in", updatedAt: 1 },
    credentialOrigin: "https://api.githubcopilot.com",
    endpoint: "https://api.githubcopilot.com/mcp/",
    hasCredential: false,
    keys: [],
    name: "GitHub",
    neverConnected: true,
    service: "github",
    slug: "github",
    status: "needs-sign-in",
    type: "mcp",
  };
  const onKey = {
    ...github,
    authKind: "bearer",
    connection: { status: "needs-key", updatedAt: 2 },
    credentialOrigin: "https://api.github.com",
    endpoint: "https://api.github.com",
    keyHelp: { keyName: "token", page: "https://github.com/settings/tokens" },
    keys: [{}],
    status: "needs-key",
    type: "api",
  };

  function render(apps: object[], keyName = "token", otherWays?: unknown[]) {
    const { onToApps, wrap } = setUp(apps);
    served.catalog = [
      {
        authMethods: [],
        category: "developer",
        description: "",
        domain: "github.com",
        examples: [],
        interfaces: [],
        keyWay: { keyName },
        name: "GitHub",
        ...(otherWays && { otherWays }),
        signInKind: "sign-in",
        slug: "github",
        tagline: "",
        tier: "featured",
      },
    ];
    return renderWithProviders(
      wrap(
        <AppFront onToApps={onToApps} reportsScreen={false} slug="github" />,
      ),
    );
  }

  it.each([
    ["token", "Use a token instead"],
    ["API key", "Use an API key instead"],
  ])("sets a service not set up yet up on its %s", async (keyName, link) => {
    render([], keyName);
    fireEvent.click(await screen.findByRole("button", { name: link }));
    await waitFor(() => {
      expect(served.mutations).toContainEqual([
        "workspace.apps.setUp",
        { way: "token", slug: "github" },
      ]);
    });
  });

  it("lists a service's other ways under its card and sets it up on the one pressed", async () => {
    render([], "token", [
      { id: "token", label: "Use a token", line: "Paste a token." },
      { id: "site", label: "Use the website", line: "Sign in on github.com." },
    ]);
    expect(await screen.findByText("Other ways to connect")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /instead/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Use the website/ }));
    await waitFor(() => {
      expect(served.mutations).toContainEqual([
        "workspace.apps.setUp",
        { slug: "github", way: "site" },
      ]);
    });
  });

  it("moves an app waiting on its sign-in to the key, and back", async () => {
    const { queryClient } = render([github]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Use a token instead" }),
    );
    setApps(queryClient, [onKey]);
    expect(await screen.findByText("Add a GitHub token")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in instead" }));
    await waitFor(() => {
      expect(served.mutations).toEqual([
        ["workspace.apps.switchWay", { slug: "github", to: "token" }],
        ["workspace.apps.switchWay", { slug: "github", to: "sign-in" }],
      ]);
    });
  });

  it("offers the key in place of Fix with Instrument once the sign-in is refused", async () => {
    render([
      {
        ...github,
        connection: { ended: "refused", status: "failed", updatedAt: 3 },
        status: "failed",
      },
    ]);
    expect(
      await screen.findByText(
        "GitHub won’t let Instrument sign in, but you can still connect with a token.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Fix with Instrument" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use a token" }));
    await waitFor(() => {
      expect(served.mutations).toEqual([
        ["workspace.apps.switchWay", { slug: "github", to: "token" }],
      ]);
    });
  });

  it("leaves an app that has connected on its sign-in", async () => {
    render([{ ...github, neverConnected: undefined }]);
    await screen.findByText("Connect GitHub");
    expect(screen.queryByRole("button", { name: /instead/ })).toBeNull();
  });
});

describe("the settings of a PC", () => {
  function render(app?: object) {
    const { onToApps, wrap } = setUp(app === undefined ? [] : [app]);
    served.catalog = [
      {
        authMethods: [],
        category: "tasks",
        description: "",
        domain: "example.com",
        examples: [],
        interfaces: [
          {
            format: "computer-settings",
            name: "Windows Settings",
            platform: "win32",
          },
        ],
        name: "Windows Settings",
        offers: {
          kinds: [
            { icon: "moon", line: "Dark mode", name: "Appearance" },
            { icon: "not-drawn-yet", line: "Pointer speed", name: "Mouse" },
          ],
          title: "Settings you can ask for",
        },
        signInKind: "none",
        slug: "windows-settings",
        tagline: "",
        tier: "listed",
      },
    ];
    renderWithProviders(
      wrap(
        <AppFront
          onToApps={onToApps}
          reportsScreen={false}
          slug="windows-settings"
        />,
      ),
    );
  }

  it("list what can be asked for, even with an icon this build lacks", async () => {
    render();
    expect(await screen.findByText("Settings you can ask for")).toBeTruthy();
    expect(screen.getByText("Pointer speed")).toBeTruthy();
  });

  it("speak of no macOS permission when they fail to connect", async () => {
    render({
      authKind: "none",
      bundled: true,
      connection: { error: "It ended.", status: "failed", updatedAt: 1 },
      endpoint: "windows-settings",
      hasCredential: false,
      keys: [],
      name: "Windows Settings",
      neverConnected: true,
      service: "windows-settings",
      slug: "windows-settings",
      status: "failed",
      type: "mcp-local",
    });
    expect(
      await screen.findByText("Windows Settings didn’t connect"),
    ).toBeTruthy();
  });
});
