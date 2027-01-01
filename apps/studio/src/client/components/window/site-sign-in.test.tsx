import { useSetAtom } from "jotai";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TabIdSchema } from "@/shared/tabs";

import { seedAppTabsAtom } from "./app-tabs";
import { WindowContext, type WindowContextValue } from "./context";
import {
  SiteSignInBar,
  useSiteSignIn,
  useSiteSignInsEnd,
} from "./site-sign-in";
import { groupHref } from "@/shared/window/window-href";
import { seedWindowTabsAtom, windowTabsAtom } from "./window-tabs";

const WINDOW_TAB = TabIdSchema.parse("window");

const { mocks } = vi.hoisted(() => ({
  mocks: {
    apps: vi.fn<() => Promise<{ apps: object[] }>>(),
    markWebSignedIn: vi.fn<(input: object) => Promise<unknown>>(),
    startWebSignIn: vi.fn<(input: object) => Promise<unknown>>(),
  },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    apps: {
      markWebSignedIn: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: mocks.markWebSignedIn,
        }),
      },
      startWebSignIn: {
        mutationOptions: () => ({ mutationFn: mocks.startWebSignIn }),
      },
    },
    workspace: {
      apps: {
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: async () => {
                const { listedApp } = await import("@/tests/listed-app");
                const { apps } = await mocks.apps();
                return { apps: apps.map(listedApp) };
              },
              queryKey: ["apps"],
            }),
          },
        },
      },
    },
  }),
}));

const CHAT = ChatIdSchema.parse("chat-1");

function notes(status: string, updatedAt = 1) {
  return {
    apps: [
      {
        connection: { status, updatedAt },
        name: "Notes",
        signIn: "https://notes.example.com/login",
        slug: "notes",
        status,
        type: "web",
      },
    ],
  };
}

function Bars() {
  useSiteSignInsEnd();
  return (
    <>
      <div data-testid="opened">
        <SiteSignInBar tabId="tab-1" />
      </div>
      <div data-testid="other">
        <SiteSignInBar tabId="tab-2" />
      </div>
    </>
  );
}

/** The window with the site's page open in a tab marked as Notes' sign-in, and another tab. */
function Tabs({ chatId = CHAT }: { chatId?: null | typeof CHAT }) {
  const seed = useSetAtom(seedWindowTabsAtom);
  useEffect(() => {
    seed({
      activeByGroup: { g: "tab-1" },
      groups: {},
      tabs: [
        {
          group: "g",
          id: "tab-1",
          kind: "page",
          openedAt: 1,
          signIn: {
            from: 1,
            slug: "notes",
            ...(chatId !== null && { chatId }),
          },
        },
        { group: "g", id: "tab-2", kind: "page", openedAt: 2 },
      ],
    });
  }, [chatId, seed]);
  return <Bars />;
}

function renderBars() {
  return renderWithProviders(<Tabs />);
}

const marked = (store: ReturnType<typeof renderBars>["store"]) =>
  store.get(windowTabsAtom).tabs.filter((tab) => tab.signIn !== undefined);

beforeEach(() => {
  mocks.apps.mockReset();
  mocks.markWebSignedIn.mockReset();
  mocks.markWebSignedIn.mockResolvedValue(undefined);
  mocks.startWebSignIn.mockReset();
  mocks.startWebSignIn.mockResolvedValue(undefined);
});

describe("the bar over a sign-in page", () => {
  it("is only over the tab the sign-in opened, and Done answers for the chat that asked", async () => {
    mocks.apps.mockResolvedValue(notes("needs-sign-in"));
    renderBars();

    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(screen.getByTestId("opened").textContent).toBe(
      "When you’re signed in to Notes, press Done.Done",
    );
    expect(screen.getByTestId("other").textContent).toBe("");
    await waitFor(() => {
      expect(mocks.markWebSignedIn.mock.calls[0]?.[0]).toEqual({
        chatId: "chat-1",
        slug: "notes",
      });
    });
  });

  it("has main read the cookies for the sign-in it is over, as when its tab comes back after a relaunch", async () => {
    mocks.apps.mockResolvedValue(notes("needs-sign-in"));
    renderBars();

    await waitFor(() => {
      expect(mocks.startWebSignIn.mock.calls.map(([input]) => input)).toEqual([
        { loadsSignIn: false, slug: "notes", tab: "tab-1" },
      ]);
    });
  });

  it("says the app connected, then goes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.apps.mockResolvedValue(notes("connected", 2));
    const { store } = renderBars();

    expect(await screen.findByText("Notes is connected.")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(marked(store)).toEqual([]);
    // Gone once it has folded away.
    await waitFor(() => {
      expect(screen.getByTestId("opened").textContent).toBe("");
    });
    // The tab stays, an ordinary one.
    expect(store.get(windowTabsAtom).tabs).toHaveLength(2);
    vi.useRealTimers();
  });

  it.each([
    { asked: "outside a chat", chatId: null, offered: true },
    { asked: "in a chat", chatId: CHAT, offered: false },
  ])(
    "offers to edit one of several accounts, connected $asked: $offered",
    async ({ chatId, offered }) => {
      const [app] = notes("connected", 2).apps;
      mocks.apps.mockResolvedValue({
        apps: [
          { ...app, account: "Harbor Desk", service: "notes" },
          {
            ...app,
            account: "Northwind",
            service: "notes",
            slug: "notes-2",
          },
        ],
      });
      renderWithProviders(<Tabs chatId={chatId} />);

      expect(await screen.findByText("Notes is connected.")).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Edit account" }) !== null,
      ).toBe(offered);
    },
  );

  it("goes at once when the app is skipped after its site opened", async () => {
    mocks.apps.mockResolvedValue(notes("declined", 2));
    const { store } = renderBars();

    await waitFor(() => {
      expect(marked(store)).toEqual([]);
    });
  });

  it("goes at once when the app connects with the key its site stood in for", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          authKind: "bearer",
          connection: { connectedAt: 2, status: "connected", updatedAt: 2 },
          name: "Notes",
          slug: "notes",
          status: "connected",
          type: "api",
        },
      ],
    });
    const { store } = renderBars();

    await waitFor(() => {
      expect(marked(store)).toEqual([]);
    });
  });

  it("stays for a skipped app whose site was opened to sign in after all", async () => {
    mocks.apps.mockResolvedValue(notes("declined", 1));
    renderBars();

    expect(await screen.findByRole("button", { name: "Done" })).toBeTruthy();
  });
});

describe("the bar over the site of an app that connects directly", () => {
  /** Notes connected through its server, its site seen signed in at `siteAt`, if ever. */
  function server(siteAt?: number) {
    return {
      apps: [
        {
          connection: {
            status: "connected",
            updatedAt: 1,
            ...(siteAt === undefined
              ? {}
              : { site: { at: siteAt, by: "person", state: "signed-in" } }),
          },
          home: "https://notes.example.com",
          name: "Notes",
          slug: "notes",
          status: "connected",
          type: "mcp",
        },
      ],
    };
  }

  it("waits on the site while the server is connected, and Done answers with no cookies read", async () => {
    mocks.apps.mockResolvedValue(server());
    renderBars();

    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(mocks.markWebSignedIn.mock.calls[0]?.[0]).toEqual({
        chatId: "chat-1",
        slug: "notes",
      });
    });
    expect(mocks.startWebSignIn).not.toHaveBeenCalled();
  });

  it("stays for a site seen signed in before it opened", async () => {
    mocks.apps.mockResolvedValue(server(1));
    renderBars();

    expect(await screen.findByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("says it is signed in once the site is seen signed in, then goes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.apps.mockResolvedValue(server(2));
    const { store } = renderBars();

    expect(await screen.findByText("Signed in to Notes.")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(marked(store)).toEqual([]);
    vi.useRealTimers();
  });
});

describe("opening a site's sign-in", () => {
  const openPage = vi.fn<WindowContextValue["openPage"]>(() => "tab-new");
  const showTab = vi.fn<NonNullable<WindowContextValue["showTab"]>>(() => true);
  // Only what the hook reads is here; the rest of the window is never asked.
  const appWindow = new Proxy(
    { browser: null, openPage, showTab },
    { get: (target, key) => Reflect.get(target, key) },
  ) as unknown as WindowContextValue;

  function Open() {
    const site = useSiteSignIn({ askedIn: CHAT, name: "Notes", slug: "notes" });
    return (
      <button onClick={site.open} type="button">
        Sign in
      </button>
    );
  }

  /** The window on group `g`, with a tab at `url` there, and one at `elsewhere` in another group, opened since. */
  function Window({ elsewhere, url }: { elsewhere?: string; url: string }) {
    const seed = useSetAtom(seedWindowTabsAtom);
    const setAppTabs = useSetAtom(seedAppTabsAtom);
    useEffect(() => {
      setAppTabs({
        recentlyClosed: [],
        selectedId: WINDOW_TAB,
        tabs: [{ id: WINDOW_TAB, pathname: groupHref("g") }],
      });
      seed({
        activeByGroup: { g: "tab-1", other: "tab-3" },
        groups: {},
        tabs: [
          { group: "g", id: "tab-1", kind: "page", openedAt: 1 },
          { group: "g", id: "tab-2", kind: "page", openedAt: 2, url },
          ...(elsewhere === undefined
            ? []
            : [
                {
                  group: "other",
                  id: "tab-3",
                  kind: "page" as const,
                  openedAt: 3,
                  url: elsewhere,
                },
              ]),
        ],
      });
    }, [elsewhere, seed, setAppTabs, url]);
    return (
      <WindowContext.Provider value={appWindow}>
        <Open />
      </WindowContext.Provider>
    );
  }

  beforeEach(() => {
    openPage.mockClear();
    showTab.mockClear();
    mocks.startWebSignIn.mockReset();
    mocks.startWebSignIn.mockResolvedValue(undefined);
    mocks.apps.mockResolvedValue({
      apps: [
        {
          ...notes("needs-sign-in").apps[0],
          endpoint: "https://notes.example.com",
        },
      ],
    });
  });

  it("goes to the tab already on the site, the one the agent opened to look", async () => {
    const { store } = renderWithProviders(
      <Window url="https://www.notes.example.com/home" />,
    );

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(showTab).toHaveBeenCalledWith("tab-2");
    });
    expect(openPage).not.toHaveBeenCalled();
    expect(marked(store).map((tab) => tab.id)).toEqual(["tab-2"]);
    await waitFor(() => {
      expect(mocks.startWebSignIn.mock.calls[0]?.[0]).toEqual({
        loadsSignIn: false,
        slug: "notes",
        tab: "tab-2",
      });
    });
  });

  it("has main read the cookies when it shows the sign-in's tab again", async () => {
    const { store } = renderWithProviders(
      <Window url="https://www.notes.example.com/home" />,
    );
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(showTab).toHaveBeenCalledWith("tab-2");
    });
    mocks.startWebSignIn.mockClear();
    showTab.mockClear();
    expect(marked(store).map((tab) => tab.id)).toEqual(["tab-2"]);

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(showTab).toHaveBeenCalledWith("tab-2");
    await waitFor(() => {
      expect(mocks.startWebSignIn.mock.calls.map(([input]) => input)).toEqual([
        { loadsSignIn: false, slug: "notes", tab: "tab-2" },
      ]);
    });
  });

  // A second Gmail account added from its app page went to the newest Gmail
  // tab of any group, taking the window to the group that tab was in.
  it("leaves a tab on the site in another group, opening the page in the group on screen", async () => {
    const { store } = renderWithProviders(
      <Window
        elsewhere="https://notes.example.com/inbox"
        url="https://elsewhere.example.org"
      />,
    );

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(openPage).toHaveBeenCalledWith("https://notes.example.com/login");
    });
    expect(showTab).not.toHaveBeenCalled();
    expect(marked(store)).toEqual([]);
  });

  it("opens the sign-in page of an account being added, where a tab on the site is signed in as another", async () => {
    const [app] = notes("needs-sign-in").apps;
    mocks.apps.mockResolvedValue({
      apps: [
        { ...app, neverConnected: true, service: "notes" },
        {
          ...app,
          service: "notes",
          slug: "notes-first",
          status: "connected",
        },
      ],
    });
    renderWithProviders(<Window url="https://notes.example.com/home" />);

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(openPage).toHaveBeenCalledWith("https://notes.example.com/login");
    });
    expect(showTab).not.toHaveBeenCalled();
  });

  it("opens the sign-in page when no tab is on the site", async () => {
    renderWithProviders(<Window url="https://elsewhere.example.org" />);

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(openPage).toHaveBeenCalledWith("https://notes.example.com/login");
    });
    expect(showTab).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mocks.startWebSignIn.mock.calls[0]?.[0]).toEqual({
        loadsSignIn: true,
        slug: "notes",
        tab: "tab-new",
      });
    });
  });

  it("opens the home of an app that connects directly, with no cookies read", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          connection: { status: "connected", updatedAt: 1 },
          home: "https://notes.example.com",
          name: "Notes",
          slug: "notes",
          status: "connected",
          type: "mcp",
        },
      ],
    });
    renderWithProviders(<Window url="https://elsewhere.example.org" />);

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(openPage).toHaveBeenCalledWith("https://notes.example.com");
    });
    expect(mocks.startWebSignIn).not.toHaveBeenCalled();
  });
});
