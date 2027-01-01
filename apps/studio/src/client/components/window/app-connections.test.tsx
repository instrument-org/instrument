import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppFront } from "./app-front";
import { WindowContext, type WindowContextValue } from "./context";
import { signInsWaitingAtom } from "./use-sign-in-landing";

const served = vi.hoisted(() => ({
  answers: {} as Record<string, (input: { slug: string }) => unknown>,
  apps: [] as object[],
  mutations: [] as [string, unknown][],
}));

// Every call the page makes is noted by its path and answers with nothing,
// but the ones a test answers and the apps it serves.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => {
        served.mutations.push([route, input]);
        return route === "workspace.apps.remove" ? {} : null;
      },
      mutate: (route, input) => {
        served.mutations.push([route, input]);
        return served.answers[route]?.(input as { slug: string }) ?? null;
      },
      query: (route) => {
        switch (route) {
          case "apps.live.catalog":
          case "apps.live.catalogMarks":
          case "workspace.permissions.cloudFolders":
          case "browserExtensions.live.list": {
            return [];
          }
          case "workspace.apps.live.list": {
            return {
              apps: served.apps.map(listedApp),
              commandLines: [],
              invalid: [],
              toSetUp: [],
            };
          }
          default: {
            return null;
          }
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

const connection = { connectedAt: 1, status: "connected", updatedAt: 1 };

const asana = {
  authKind: "oauth",
  connection: { ...connection, toolCount: 42 },
  credentialOrigin: "https://mcp.asana.com",
  endpoint: "https://mcp.asana.com/v2/mcp",
  hasCredential: false,
  home: "https://app.asana.com",
  name: "Asana",
  service: "asana",
  slug: "asana",
  status: "connected",
  type: "mcp",
};

const signedOut = {
  ...asana,
  connection: { ...connection, status: "needs-sign-in" },
  status: "needs-sign-in",
};

const onSite = {
  ...asana,
  authKind: "none",
  connection,
  endpoint: "https://app.asana.com",
  signIn: "https://app.asana.com",
  type: "web",
};

const key = {
  authKind: "bearer",
  connectedHere: true,
  connection,
  credentialOrigin: "https://app.asana.com",
  endpoint: "https://app.asana.com/api/1.0",
  hasCredential: true,
  keyHelp: {
    keyName: "personal access token",
    page: "https://app.asana.com/0/my-apps",
  },
  keys: [{ endsIn: "3f9c", isSaved: true, savedAt: Date.UTC(2026, 10, 2, 12) }],
  name: "Asana",
  offers: [],
  service: "asana",
  slug: "asana.api",
  status: "connected",
  type: "api",
  ways: [],
};

const tools = {
  ...asana,
  connectedHere: true,
  keys: [],
  offers: [],
  slug: "asana.tools",
  ways: [],
};

const keyOffer = {
  adds: "Attach files to tasks",
  id: "api",
  keyName: "personal access token",
  kind: "key",
};
const signInOffer = { id: "tools", kind: "sign-in" };

const openScreen = vi.fn();

function open(app: object, slug = "asana") {
  served.apps = [app];
  return renderWithProviders(
    <WindowContext.Provider
      value={
        new Proxy(
          { ask: vi.fn(), browser: {}, openPage: vi.fn(), openScreen },
          { get: (target, name) => Reflect.get(target, name) },
        ) as unknown as WindowContextValue
      }
    >
      <AppFront onToApps={vi.fn()} reportsScreen={false} slug={slug} />
    </WindowContext.Provider>,
  );
}

function setApps(
  queryClient: {
    setQueryData: (key: readonly unknown[], data: unknown) => void;
  },
  app: object,
) {
  // What a control that mounts later reads again.
  served.apps = [app];
  act(() => {
    queryClient.setQueryData(
      rpcClient.workspace.apps.live.list.experimental_liveKey(),
      {
        apps: [listedApp(app)],
        commandLines: [],
        invalid: [],
        toSetUp: [],
      },
    );
  });
}

/** The row a connection's title names: its words, and its controls. */
async function row(title: string) {
  const element = (await screen.findByText(title, { selector: "p" }))
    .parentElement?.parentElement;
  if (!element) {
    throw new Error(`"${title}" titles no row.`);
  }
  return element;
}

/** The row's line under its title, then what it offers. */
async function said(title: string) {
  const element = await row(title);
  const line = element.querySelector("p + div")?.textContent ?? "";
  return [
    line,
    ...within(element)
      .queryAllByRole("button")
      .map(
        (button) =>
          `[${button.getAttribute("aria-label") ?? button.textContent}]`,
      ),
  ];
}

/** The account's own row: its line, then what it offers past editing it. */
async function account() {
  const title = await screen.findByRole("button", { name: "Asana" });
  const element = title.parentElement?.parentElement?.parentElement;
  if (!element) {
    throw new Error("The account has no row.");
  }
  return [
    element.querySelector("p + div")?.textContent ?? "",
    ...within(element)
      .queryAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent)
      .filter((name) => !["Asana", "Edit account"].includes(name))
      .map((name) => `[${name}]`),
  ];
}

const press = (name: string, within_: HTMLElement = document.body) => {
  fireEvent.click(within(within_).getByRole("button", { name }));
};
/** The first menu by a name, the page's own, or the account's under it. */
const openMenu = async (name: string, of: "account" | "page" = "page") => {
  const menus = await screen.findAllByRole("button", { name });
  const menu = menus.at(of === "page" ? 0 : -1);
  if (menu) {
    fireEvent.keyDown(menu, { key: "Enter" });
  }
};
/** Opens the account's connections from its menu. */
const openConnections = async () => {
  await openMenu("More for Asana", "account");
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Connections…" }),
  );
  await screen.findByRole("dialog");
};
const sent = (route: string) =>
  served.mutations.filter(([each]) => each === route).map(([, input]) => input);

beforeEach(() => {
  // The year the key below was saved in: a date from another says its year.
  vi.useFakeTimers({ now: Date.UTC(2026, 10, 20, 12), toFake: ["Date"] });
  served.answers = {};
  served.mutations = [];
  openScreen.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("an app with one connection and nothing to add", () => {
  it("reads as one with its site beside it", async () => {
    open(asana);
    expect(await account()).toEqual(["Connected", "[More for Asana]"]);
    await openConnections();
    expect(await said("Direct connection")).toEqual(["Connected · 42 tools"]);
    expect(await said("Website")).toEqual([
      "Sign in so chats can use the site",
      "[Sign in]",
    ]);
    expect(screen.queryByText("Personal access token")).toBeNull();
  });
});

describe("an app with several connections", () => {
  it.each([
    [
      "all of them working",
      ["Direct connection and personal access token", "[More for Asana]"],
      asana,
      key,
      ["Connected · 42 tools", "[More for Direct connection]"],
      [
        "Ends in 3f9c · saved Nov 2Sent to app.asana.com",
        "[Replace]",
        "[More for Personal access token]",
      ],
    ],
    [
      "its own signed out",
      [
        "Direct connection · Signed out",
        "[Sign in again]",
        "[Other ways to sign in]",
        "[More for Asana]",
      ],
      signedOut,
      key,
      ["Signed out", "[Sign in again]", "[Other ways to sign in]"],
      [
        "Ends in 3f9c · saved Nov 2Sent to app.asana.com",
        "[Replace]",
        "[More for Personal access token]",
      ],
    ],
    [
      "a key the service refused",
      [
        "Asana didn’t accept the personal access token",
        "[Replace key]",
        "[More for Asana]",
      ],
      asana,
      {
        ...key,
        connection: { ...connection, keyRefused: true, status: "failed" },
        status: "failed",
      },
      ["Connected · 42 tools", "[More for Direct connection]"],
      [
        "Asana didn’t accept the personal access token",
        "[Replace]",
        "[More for Personal access token]",
      ],
    ],
    [
      "the key saved on another computer alone",
      ["Connected", "[More for Asana]"],
      asana,
      {
        ...key,
        connection: { ...connection, status: "needs-key" },
        elsewhere: "connected on Mac Studio",
        hasCredential: false,
        keys: [{ isSaved: false }],
        status: "needs-key",
      },
      ["Connected · 42 tools"],
      [
        "Connected on Mac Studio",
        "[Add key]",
        "[More for Personal access token]",
      ],
    ],
    [
      "a key the person disconnected",
      ["Connected", "[More for Asana]"],
      asana,
      {
        ...key,
        connection: undefined,
        hasCredential: false,
        keys: [{ isSaved: false }],
        status: "needs-key",
      },
      ["Connected · 42 tools"],
      ["Needs a key", "[Add key]", "[More for Personal access token]"],
    ],
    [
      "a key that worked and then failed its test",
      [
        "Personal access token · Couldn’t connect",
        "[Try again]",
        "[More for Asana]",
      ],
      asana,
      {
        ...key,
        connection: { ...connection, status: "failed" },
        status: "failed",
      },
      ["Connected · 42 tools", "[More for Direct connection]"],
      ["Couldn’t connect", "[Try again]", "[More for Personal access token]"],
    ],
    [
      "a first key that never worked",
      ["Connected", "[More for Asana]"],
      asana,
      {
        ...key,
        connection: { status: "failed", updatedAt: 1 },
        neverConnected: true,
        status: "failed",
      },
      ["Connected · 42 tools", "[More for Direct connection]"],
      [
        "Couldn’t connect",
        "[Try again]",
        "[Replace]",
        "[More for Personal access token]",
      ],
    ],
    [
      "a key saved for the address the app was at",
      ["Personal access token · Needs a key", "[Add key]", "[More for Asana]"],
      asana,
      {
        ...key,
        connection: { ...connection, status: "needs-key" },
        keys: [{ isSaved: false }],
        status: "needs-key",
      },
      ["Connected · 42 tools", "[More for Direct connection]"],
      ["Needs a key", "[Add key]", "[More for Personal access token]"],
    ],
  ])(
    "has a row for each: %s",
    async (_, whole, own, further, direct, token) => {
      open({ ...own, ways: [further] });
      expect(await account()).toEqual(whole);
      await openConnections();
      expect(await said("Personal access token")).toEqual(token);
      expect(await said("Direct connection")).toEqual(direct);
    },
  );

  it("says why a connection failed, and drops it while another key is given", async () => {
    open({
      ...asana,
      ways: [
        {
          ...key,
          connection: {
            error: "HTTP 400: Malformed token",
            status: "failed",
            updatedAt: 1,
          },
          status: "failed",
        },
      ],
    });
    await openConnections();
    expect(await screen.findByText("HTTP 400: Malformed token")).toBeTruthy();
    press("Replace");
    expect(
      await screen.findByLabelText("Asana personal access token"),
    ).toBeTruthy();
    expect(screen.queryByText("HTTP 400: Malformed token")).toBeNull();
  });

  it.each([
    [
      "disconnected",
      {
        connection: undefined,
        hasCredential: false,
        keys: [{ isSaved: false }],
        status: "needs-key",
      },
    ],
    [
      "refused",
      {
        connection: { ...connection, keyRefused: true, status: "failed" },
        status: "failed",
      },
    ],
  ])("keeps a key's field while it is replaced and %s", async (_, now) => {
    const { queryClient } = open({ ...asana, ways: [key] });
    await openConnections();
    press("Replace");
    expect(
      await screen.findByPlaceholderText("Paste the new key"),
    ).toBeTruthy();
    setApps(queryClient, { ...asana, ways: [{ ...key, ...now }] });
    expect(
      await screen.findByLabelText("Asana personal access token"),
    ).toBeTruthy();
    press("Cancel");
    await vi.waitFor(() => {
      expect(screen.queryByText("Personal access token")).toBeNull();
    });
  });

  it("sends the key of a server on this computer nowhere", async () => {
    open({
      ...asana,
      authKind: "env",
      connection,
      credentialOrigin: "node-package:@acme/mcp",
      hasCredential: true,
      keyHelp: { keyName: "license key" },
      keys: [{ endsIn: "a1b2", isSaved: true }],
      type: "mcp-local",
      ways: [key],
    });
    await openConnections();
    expect((await said("License key"))[0]).toBe("Ends in a1b2");
    expect((await said("Personal access token"))[0]).toContain("Sent to");
  });

  it("offers the sign-in of a site nobody has looked at, beside a key that works", async () => {
    open({
      ...onSite,
      connection: undefined,
      status: "untested",
      ways: [key],
    });
    expect(await account()).toEqual([
      "Personal access token",
      "[More for Asana]",
    ]);
    await openConnections();
    expect(await said("Website")).toEqual([
      expect.stringMatching(/^Not checked on this .* yet$/),
      "[Sign in]",
    ]);
    expect(
      (await row("Website")).querySelector(".text-warning-700"),
    ).toBeNull();
  });

  it("asks for the app's own first where none works, over the others", async () => {
    open({
      ...signedOut,
      ways: [
        {
          ...key,
          connection: { ...connection, keyRefused: true, status: "failed" },
          status: "failed",
        },
      ],
    });
    expect(
      await screen.findByText("You’ve been signed out of Asana."),
    ).toBeTruthy();
    expect((await said("Personal access token"))[0]).toBe(
      "Asana didn’t accept the personal access token",
    );
  });

  it("only asks for the app's own once every one was disconnected", async () => {
    open({
      ...signedOut,
      ways: [
        {
          ...key,
          connection: undefined,
          elsewhere: "connected on Mac Studio",
          hasCredential: false,
          keys: [{ isSaved: false }],
          status: "needs-key",
        },
      ],
    });
    expect(await screen.findByText("Connected on Mac Studio.")).toBeTruthy();
    expect(screen.queryByText("Personal access token")).toBeNull();
  });

  it("opens on the app's page by a connection's own name", async () => {
    open({ ...asana, ways: [key] }, "asana.api");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Asana" }),
    ).toBeTruthy();
    await openConnections();
    expect(await said("Direct connection")).toContain("Connected · 42 tools");
  });

  it("ends them all from the app's menu, though only the key works", async () => {
    open({ ...signedOut, ways: [key] });
    await openMenu("More for Asana", "account");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Disconnect…" }),
    );
    expect(
      await screen.findByText(
        "The saved key will be deleted. You’ll need it to connect Asana again.",
      ),
    ).toBeTruthy();
    expect(sent("workspace.apps.disconnect")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await vi.waitFor(() => {
      expect(sent("workspace.apps.disconnect")).toEqual([{ slug: "asana" }]);
    });
  });

  it.each([
    ["Direct connection", "asana.tools", false],
    ["Personal access token", "asana.api", true],
  ])("ends the one its row's menu is for: %s", async (title, slug, asks) => {
    open({ ...asana, ways: [key] });
    await openConnections();
    await openMenu(`More for ${title}`);
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: asks ? "Disconnect…" : "Disconnect",
      }),
    );
    if (asks) {
      fireEvent.click(
        await screen.findByRole("button", { name: "Disconnect" }),
      );
    }
    await vi.waitFor(() => {
      expect(sent("workspace.apps.disconnect")).toEqual([{ slug }]);
    });
  });

  it("takes a further one off alone, after asking", async () => {
    open({ ...asana, ways: [key] });
    await openConnections();
    await openMenu("More for Personal access token");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove…" }));
    expect(
      await screen.findByText("Remove the Asana personal access token?"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The saved key will be deleted. You’ll need it to connect again.",
      ),
    ).toBeTruthy();
    press("Remove");
    await vi.waitFor(() => {
      expect(sent("workspace.apps.remove")).toEqual([{ slug: "asana.api" }]);
    });
  });

  it("tests each, and names the one that failed", async () => {
    const failed = vi.spyOn(toast, "error");
    served.answers["workspace.apps.test"] = ({ slug }) => ({
      checks: [{ detail: "No answer.", name: "call", status: "fail" }],
      passed: slug === "asana",
      slug,
    });
    open({ ...asana, ways: [key] });
    await openMenu("More for Asana");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Check Connection" }),
    );
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledWith(
        "Couldn’t connect Asana",
        expect.objectContaining({
          cause: "No answer.",
          line: "Personal access token",
        }),
      );
    });
    expect(sent("workspace.apps.test")).toEqual([
      { slug: "asana" },
      { slug: "asana.api" },
    ]);
  });
});

describe("a connection the page offers", () => {
  it("adds a key, and asks for it under the account's row", async () => {
    served.answers["workspace.apps.addConnection"] = () => ({
      signsIn: false,
      slug: "asana.api",
    });
    const app = { ...asana, offers: [keyOffer] };
    const { queryClient } = open(app);
    await openConnections();
    expect(await said("Personal access token")).toEqual([
      "Attach files to tasks",
      "[Add key]",
    ]);
    press("Add key");
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await vi.waitFor(() => {
      expect(sent("workspace.apps.addConnection")).toEqual([
        { id: "api", slug: "asana" },
      ]);
    });
    setApps(queryClient, {
      ...app,
      ways: [
        {
          ...key,
          connection: undefined,
          hasCredential: false,
          keys: [{ isSaved: false }],
          neverConnected: true,
          status: "needs-key",
        },
      ],
    });
    expect(
      await screen.findByLabelText("Asana personal access token"),
    ).toBeTruthy();
    // Not given: the foot of the card still offers it.
    press("Cancel");
    expect(screen.queryByLabelText("Asana personal access token")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /^Add personal access token/ }),
    );
    expect(
      await screen.findByLabelText("Asana personal access token"),
    ).toBeTruthy();
    expect(sent("workspace.apps.addConnection")).toHaveLength(1);

    // Given and working, its field goes and the account has it.
    setApps(queryClient, { ...app, ways: [key] });
    await vi.waitFor(() => {
      expect(screen.queryByLabelText("Asana personal access token")).toBeNull();
    });
    expect((await account())[0]).toBe(
      "Direct connection and personal access token",
    );
    expect(screen.queryByText("Personal access token")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Add personal access token/ }),
    ).toBeNull();
  });

  const added = {
    ...tools,
    connection: undefined,
    neverConnected: true,
    status: "needs-sign-in",
  };

  it.each([
    ["the foot of the card", false],
    ["the account's connections", true],
  ])(
    "adds the direct connection from %s, and starts its sign-in once",
    async (_, isInDialog) => {
      served.answers["workspace.apps.addConnection"] = () => ({
        signsIn: true,
        slug: "asana.tools",
      });
      served.answers["workspace.apps.startOAuth"] = () => ({
        status: "started",
        url: "https://app.asana.com/-/oauth_authorize",
      });
      const app = { ...onSite, offers: [signInOffer] };
      const { queryClient, store } = open(app);
      if (isInDialog) {
        await openConnections();
        expect(await said("Direct connection")).toEqual([
          "Works in Asana without opening a tab",
          "[Add]",
          "[Other ways to sign in]",
        ]);
        press("Add");
      } else {
        fireEvent.click(
          await screen.findByRole("button", { name: /^Add direct connection/ }),
        );
      }
      await vi.waitFor(() => {
        expect(sent("workspace.apps.addConnection")).toEqual([
          { id: "tools", slug: "asana" },
        ]);
      });
      setApps(queryClient, { ...app, ways: [added] });
      await vi.waitFor(() => {
        expect(sent("workspace.apps.startOAuth")).toMatchObject([
          { slug: "asana.tools" },
        ]);
      });
      await vi.waitFor(() => {
        expect(store.get(signInsWaitingAtom).has("asana.tools")).toBe(true);
      });
      expect(sent("workspace.apps.startOAuth")).toHaveLength(1);
      // The account's row waits on it, and nothing offers to add it meanwhile.
      await vi.waitFor(async () => {
        expect(await account()).toEqual([
          "Finish signing in on the page that opened",
          "[Cancel]",
          "[Sign in]",
          "[Other ways to sign in]",
          "[More for Asana]",
        ]);
      });
      expect(
        screen.queryByRole("button", { name: /^Add direct connection/ }),
      ).toBeNull();
    },
  );

  it.each([
    [
      "didn’t finish",
      undefined,
      [
        "Couldn’t add direct connection",
        "[Fix with Instrument]",
        "[Try again]",
        "[Other ways to sign in]",
      ],
    ],
    [
      "was refused",
      "refused",
      [
        "Asana didn’t allow it",
        "[Fix with Instrument]",
        "[Try again]",
        "[Other ways to sign in]",
      ],
    ],
  ])("keeps the site connected when adding %s", async (_, ended, expected) => {
    open({
      ...onSite,
      offers: [signInOffer],
      ways: [
        {
          ...added,
          connection: { ended, status: "failed", updatedAt: 2 },
          status: "failed",
        },
      ],
    });
    expect((await account())[0]).toBe(
      "Website · Couldn’t add direct connection",
    );
    press("Couldn’t add direct connection");
    await screen.findByRole("dialog");
    expect(await said("Direct connection")).toEqual(expected);
    expect((await said("Website"))[0]).toMatch(/^Signed in on this/);
  });
});
