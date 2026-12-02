import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppFront } from "./app-front";
import { WindowContext, type WindowContextValue } from "./context";
import { type GroupTab, GroupTabContext } from "./group-tab";
import { signInsDueAtom } from "./use-connect-from-directory";

const served = vi.hoisted(() => ({
  apps: [] as unknown[],
  catalog: [] as unknown[],
  mutations: [] as [string, unknown][],
}));

// Every call the page makes answers with nothing, but the apps and the
// directory, which the test serves. Each mutation is noted by its path.
vi.mock("@/client/rpc/client", () => {
  const answers: Record<string, () => unknown> = {
    "apps.live.catalog": () => served.catalog,
    "apps.live.list": () => ({ apps: served.apps, invalid: [], toSetUp: [] }),
  };
  const at = (path: string[]): unknown =>
    new Proxy(() => {}, {
      apply: () => null,
      get: (_target, key) => {
        if (typeof key !== "string") {
          return;
        }
        const named = path.join(".");
        if (key === "experimental_liveOptions" || key === "queryOptions") {
          return () => ({
            queryFn: answers[named] ?? (() => null),
            queryKey: [named],
          });
        }
        if (key === "mutationOptions") {
          return (options: object = {}) => ({
            ...options,
            mutationFn: async (input: unknown) => {
              served.mutations.push([named, input]);
              return null;
            },
          });
        }
        if (key === "call") {
          return async () => null;
        }
        return at([...path, key]);
      },
    });
  return { rpcClient: at([]) };
});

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

function setUp(apps: unknown[]) {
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
    isShown: true,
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
  queryClient: { setQueryData: (key: string[], data: unknown) => void },
  apps: unknown[],
) {
  act(() => {
    queryClient.setQueryData(["apps.live.list"], {
      apps,
      invalid: [],
      toSetUp: [],
    });
  });
}

beforeEach(() => {
  served.mutations = [];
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
    const opens = screen.getAllByRole("button", { name: "Open" });
    expect(opens).toHaveLength(2);

    fireEvent.click(opens[1] as HTMLElement);
    expect(openPage).toHaveBeenCalledWith(personal.home);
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
    expect(screen.getByText("sam@acme.co")).toBeTruthy();
    expect(screen.queryByText("No app called “gmail-2”.")).toBeNull();
    expect(onToApps).not.toHaveBeenCalled();
    // Its address moves to the account left, which the tab is titled by.
    expect(onToAccount).toHaveBeenCalledWith("gmail");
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

  it("takes the new account away on Cancel, leaving the page", async () => {
    const { onToApps, wrap } = setUp([gmail, added]);
    renderWithProviders(
      wrap(<AppFront onToApps={onToApps} reportsScreen={false} slug="gmail" />),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(served.mutations).toContainEqual([
        "apps.remove",
        { slug: "gmail-3" },
      ]);
    });
    expect(onToApps).not.toHaveBeenCalled();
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
    expect(screen.getByText("Things to ask")).toBeTruthy();
    expect(screen.getByText("What did my team send me today?")).toBeTruthy();
  });
});
