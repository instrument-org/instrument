import { listedApp } from "@/tests/listed-app";
import { useSetAtom } from "jotai";
import { type BrowserTabsHandle } from "@/client/components/window/browser-tabs";
import {
  WindowContext,
  type WindowContextValue,
} from "@/client/components/window/context";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { seedAppTabsAtom } from "@/client/components/window/app-tabs";
import { groupHref } from "@/shared/window/window-href";
import {
  seedWindowTabsAtom,
  windowTabsAtom,
} from "@/client/components/window/window-tabs";
import { TabIdSchema } from "@/shared/tabs";
import {
  act,
  createEvent,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ToolConnectApp } from "./tool-connect-app";

const { mocks, mutation, query } = vi.hoisted(() => ({
  mocks: {
    apps: vi.fn<() => Promise<unknown>>(),
    disabled: vi.fn<() => Promise<unknown>>(),
    grok: vi.fn<() => Promise<unknown>>(),
    setEnabled:
      vi.fn<(input: { enabled: boolean; id: string }) => Promise<unknown>>(),
    signIn: vi.fn<() => Promise<unknown>>(),
    allow: vi.fn<(input: { slug: string }) => Promise<unknown>>(),
    allowKeyHosts: vi.fn<(input: object) => Promise<unknown>>(),
    declineSignIn:
      vi.fn<(input: { askId: string; id: string }) => Promise<unknown>>(),
    dismiss:
      vi.fn<(input: { plan?: string; slug: string }) => Promise<unknown>>(),
    markWebSignedIn:
      vi.fn<(input: { chatId?: string; slug: string }) => Promise<unknown>>(),
    packagePublished: vi.fn<() => Promise<unknown>>(),
    setCredential: vi.fn<(input: object) => Promise<unknown>>(),
    siteInsteadOfKey: vi.fn<() => Promise<null | string>>(),
    startOAuth:
      vi.fn<
        (input: { chatId?: string; opensIn: string }) => Promise<unknown>
      >(),
  },
  mutation: (mutationFn = () => Promise.resolve()) => ({
    mutationOptions: (options: object) => ({ ...options, mutationFn }),
  }),
  query: (key: string, queryFn: () => Promise<unknown>) => ({
    experimental_liveOptions: () => ({ queryFn, queryKey: [key] }),
  }),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    apps: {
      live: {
        catalogMarks: query("catalogMarks", () => Promise.resolve([])),
      },
      markWebSignedIn: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: mocks.markWebSignedIn,
        }),
      },
      startWebSignIn: mutation(),
    },
    workspace: {
      apps: {
        cancelOAuth: mutation(),
        packagePublished: {
          // A skipped input is a symbol, which oRPC turns into no query.
          queryOptions: ({ input }: { input: unknown }) => ({
            enabled: typeof input !== "symbol",
            queryFn: mocks.packagePublished,
            queryKey: ["packagePublished"],
          }),
        },
        siteInsteadOfKey: {
          queryOptions: ({ input }: { input: unknown }) => ({
            enabled: typeof input !== "symbol",
            queryFn: mocks.siteInsteadOfKey,
            queryKey: ["siteInsteadOfKey"],
          }),
        },
        startOAuth: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.startOAuth,
          }),
        },
        live: {
          list: query("apps", async () => {
            const served = (await mocks.apps()) as
              | { apps?: object[] }
              | undefined;
            return served?.apps
              ? { ...served, apps: served.apps.map(listedApp) }
              : served;
          }),
        },
        allowKeyHosts: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.allowKeyHosts,
          }),
        },
        setCredential: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.setCredential,
          }),
        },
        allow: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.allow,
          }),
        },
        dismiss: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.dismiss,
          }),
        },
      },

      grokAccount: { live: { status: query("grok", mocks.grok) } },
      providerConfig: {
        live: { disabled: query("disabled", mocks.disabled) },
        setEnabled: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.setEnabled,
          }),
        },
      },
      chats: {
        declineSignIn: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: mocks.declineSignIn,
          }),
        },
        live: { signIn: query("signIn", mocks.signIn) },
      },
    },
    utils: {
      openExternalLink: mutation(),
      browserOpenTarget: {
        queryOptions: (options: object) => ({
          ...options,
          queryFn: () => Promise.resolve({ appName: "Safari" }),
          queryKey: ["browser"],
        }),
      },
    },
  }),
}));

const openPage = vi.fn<(url: string) => string | undefined>();
const showTab = vi.fn<(id: string) => boolean>();

/** Outlook as the Apps list draws it, its sign-in having ended this way. */
function outlook(
  connection: {
    ended?: "canceled" | "expired" | "refused";
    error?: string;
    site?: { at: number; by: "person"; state: "signed-in" | "signed-out" };
    status: "failed" | "needs-key" | "needs-sign-in";
  },
  type: "mcp" | "web" = "mcp",
) {
  return {
    apps: [
      {
        authKind: connection.status === "needs-key" ? "bearer" : "oauth",
        connection: { ...connection, updatedAt: 1 },
        credentialOrigin: "https://graph.microsoft.com",
        endpoint: "https://graph.microsoft.com/v1.0",
        hasCredential: false,
        keys: [{ isSaved: false }],
        name: "Outlook",
        site: "https://outlook.office.com",
        ...(type === "web"
          ? { signIn: "https://outlook.office.com", type }
          : { type }),
        slug: "outlook",
        status: connection.status,
      },
    ],
  };
}

function renderCard(
  chatId?: string,
  output?: Extract<
    Parameters<typeof ToolConnectApp>[0]["part"],
    { state: "output-available" }
  >["output"],
) {
  const window = {
    ...(chatId === undefined ? {} : { chatId: ChatIdSchema.parse(chatId) }),
    ask: vi.fn(),
    // Only whether there is one is read here.
    browser: {} as BrowserTabsHandle,
    openPage,
    openPath: vi.fn(),
    openScreen: vi.fn(),
    showTab,
  } satisfies WindowContextValue;
  const rendered = renderWithProviders(
    <WindowContext.Provider value={window}>
      <OpenTab />
      <ToolConnectApp
        part={{
          input: { reason: "So I can read your mail.", slugs: ["outlook"] },
          metadata: {
            createdAt: new Date(1),
            endedAt: new Date(2),
            id: PART_ID,
            messageId: StoreId.newMessageId(),
            sessionId: StoreId.newSessionId(),
          },
          // Stored bare, as a call before cards with several apps did.
          output: output ?? {
            kind: "sign-in",
            name: "Outlook",
            slug: "outlook",
            state: "asked",
          },
          state: "output-available",
          toolCallId: "call-1",
          type: "tool-connect_app",
        }}
      />
    </WindowContext.Provider>,
  );
  return { ...rendered, ask: window.ask, openScreen: window.openScreen };
}

const PART_ID = StoreId.newPartId();

/** A tab the agent opened on a site before it asked, in the group on screen, where a test puts one. */
let agentTabUrl: string | undefined;

/** The tab the window's open answers ("tab-1"), which a site's sign-in is marked on. */
function OpenTab() {
  const seed = useSetAtom(seedWindowTabsAtom);
  const setAppTabs = useSetAtom(seedAppTabsAtom);
  useEffect(() => {
    setAppTabs({
      recentlyClosed: [],
      selectedId: WINDOW_TAB,
      tabs: [{ id: WINDOW_TAB, pathname: groupHref("g") }],
    });
    seed({
      activeByGroup: { g: "tab-1" },
      groups: {},
      tabs: [
        { group: "g", id: "tab-1", kind: "page", openedAt: 1 },
        ...(agentTabUrl === undefined
          ? []
          : [
              {
                group: "g",
                id: "tab-agent",
                kind: "page" as const,
                openedAt: 2,
                url: agentTabUrl,
              },
            ]),
      ],
    });
  }, [seed, setAppTabs]);
  return null;
}

const WINDOW_TAB = TabIdSchema.parse("window");

/** The card's lines and buttons, lines first. */
function reads(): string[] {
  return [
    ...screen
      .getAllByText(/./, {
        selector:
          "p, div.font-medium, div.font-medium > span, span.truncate, span.text-xs",
      })
      .map((line) => line.textContent ?? ""),
    ...screen
      .getAllByRole("button")
      .map((button) => `[${button.textContent ?? ""}]`),
  ];
}

beforeEach(() => {
  mocks.signIn.mockReset();
  mocks.signIn.mockResolvedValue(null);
  mocks.declineSignIn.mockReset();
  mocks.apps.mockReset();
  mocks.grok.mockReset();
  mocks.grok.mockResolvedValue({ accounts: [] });
  mocks.disabled.mockReset();
  mocks.disabled.mockResolvedValue([]);
  mocks.setEnabled.mockReset();
  mocks.dismiss.mockReset();
  mocks.markWebSignedIn.mockReset();
  mocks.siteInsteadOfKey.mockReset();
  mocks.siteInsteadOfKey.mockResolvedValue(null);
  mocks.startOAuth.mockReset();
  mocks.setCredential.mockReset();
  mocks.allowKeyHosts.mockReset();
  agentTabUrl = undefined;
  openPage.mockReset();
  showTab.mockReset();
  showTab.mockReturnValue(true);
});

/** Once the card has read the apps and the chat's sign-in. */
async function settled() {
  await waitFor(() => {
    expect(mocks.apps).toHaveBeenCalled();
    expect(mocks.signIn).toHaveBeenCalled();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
}

describe("the card for a local server that reads a key", () => {
  it.each([
    { asks: "[Allow]", status: "needs-approval" },
    { asks: "[Save]", status: "needs-key" },
  ])("asks $asks when the app $status", async ({ asks, status }) => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          authKind: "env",
          bundled: false,
          connection: { status, updatedAt: 1 },
          credentialOrigin: "node-package:service-mcp",
          endpoint: "service-mcp",
          hasCredential: false,
          inDirectory: true,
          keys: [{ isSaved: false }],
          name: "Local",
          runs: "the npm package service-mcp",
          slug: "outlook",
          status,
          type: "mcp-local",
        },
      ],
    });
    renderCard(undefined, {
      kind: "run",
      name: "Local",
      runs: "the npm package service-mcp",
      slug: "outlook",
      state: "asked",
    });

    await waitFor(() => {
      expect(reads()).toContain(asks);
    });
    if (status === "needs-key") {
      expect(reads()).toContain("Sent only to the npm package service-mcp.");
    }
  });

  it("says what Allow runs on a skipped row too", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          authKind: "env",
          bundled: false,
          connection: { status: "declined", updatedAt: 1 },
          credentialOrigin: "node-package:service-mcp",
          endpoint: "service-mcp",
          hasCredential: false,
          inDirectory: true,
          keys: [],
          name: "Local",
          runs: "the npm package service-mcp",
          slug: "outlook",
          status: "declined",
          type: "mcp-local",
        },
        ...google({}).apps,
      ],
    });
    renderCard(undefined, {
      apps: [
        {
          kind: "run",
          name: "Local",
          runs: "the npm package service-mcp",
          slug: "outlook",
          state: "asked",
        },
        { kind: "sign-in", name: "Gmail", slug: "gmail", state: "asked" },
      ],
    });

    expect(await screen.findByText("Skipped")).toBeTruthy();
    expect(reads()).toContain("[Allow]");
    expect(
      screen.getByText(/^Instrument will install and run the npm package/),
    ).toBeTruthy();
  });
});

describe("the card for a server whose package anyone could have published", () => {
  const card = (
    inDirectory: boolean,
    asked = "the npm package service-mcp",
  ) => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          authKind: "none",
          bundled: false,
          connection: { status: "needs-approval", updatedAt: 1 },
          credentialOrigin: "node-package:service-mcp",
          endpoint: "service-mcp",
          hasCredential: false,
          inApp: false,
          inDirectory,
          keys: [],
          name: "Local",
          runs: "the npm package service-mcp",
          slug: "outlook",
          status: "needs-approval",
          type: "mcp-local",
        },
      ],
    });
    renderCard(undefined, {
      kind: "run",
      name: "Local",
      runs: asked,
      slug: "outlook",
      state: "asked",
    });
  };

  it("names what runs since the setup changed, and allows that", async () => {
    card(true, "the npm package other-mcp");
    expect(
      await screen.findByText(
        /^The setup for Local has changed\. Instrument will install and run the npm package service-mcp on/,
      ),
    ).toBeTruthy();
    mocks.allow.mockResolvedValue({ checks: [], passed: true });
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await vi.waitFor(() => {
      expect(mocks.allow.mock.calls.at(-1)?.[0]).toMatchObject({
        allowedToRun: "the npm package service-mcp",
        slug: "outlook",
      });
    });
  });

  it("says it is not in the directory at once, then when it was first published", async () => {
    let answer: (at: number) => void = () => undefined;
    mocks.packagePublished.mockReturnValue(
      new Promise<number>((resolve) => {
        answer = resolve;
      }),
    );
    card(false);

    await screen.findByText(/Not in the app directory\.$/);
    answer(Date.now() - 6 * 24 * 60 * 60 * 1000);
    expect(
      await screen.findByText(
        /service-mcp on this .+\. Not in the app directory\. First published 6 days ago\.$/,
      ),
    ).toBeTruthy();
  });

  it("says nothing more of one the directory names", async () => {
    card(true);
    expect(
      await screen.findByText(/install and run the npm package service-mcp/),
    ).toBeTruthy();
    expect(screen.queryByText(/app directory/)).toBeNull();
    expect(mocks.packagePublished).not.toHaveBeenCalled();
  });
});

describe("the card for a command line", () => {
  it("says whose sign-in Connect gives, and opens the service's page for another way", async () => {
    mocks.apps.mockResolvedValue({
      apps: [],
      commandLines: [
        {
          command: "gh",
          connection: {
            account: "sam",
            status: "needs-approval",
            updatedAt: 1,
          },
          credentialOrigin: "",
          endpoint: "gh",
          givesSignIn: true,
          hasCredential: false,
          keys: [],
          name: "GitHub",
          service: "github",
          slug: "github-cli",
          status: "needs-approval",
          type: "cli",
        },
      ],
    });
    const { openScreen } = renderCard(undefined, {
      command: "gh",
      kind: "run",
      name: "GitHub",
      slug: "github-cli",
      state: "asked",
    });

    expect(
      await screen.findByText(/^Signed in as sam with gh on/),
    ).toBeTruthy();
    expect(reads()).toContain("[Connect]");
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Other ways to connect" }),
      { button: 0, ctrlKey: false, pointerType: "mouse" },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Other Ways to Connect" }),
    );
    expect(openScreen).toHaveBeenCalledWith("/apps/github", {
      gesture: "split",
    });

    mocks.allow.mockResolvedValue({ checks: [], passed: true });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await vi.waitFor(() => {
      expect(mocks.allow.mock.calls[0]?.[0]).toMatchObject({
        slug: "github-cli",
      });
    });
  });
});

describe("the card for one of the Mac's own apps", () => {
  const TURN_ON =
    "Turn on Instrument in System Settings › Privacy & Security › Reminders, then connect again.";
  const ASKS = "You’ll be asked to allow access to Reminders when you connect.";

  // macOS asks once, so an app it refused is only told where to turn it on.
  it.each([
    { left: TURN_ON, says: ASKS, status: "needs-approval" },
    { left: ASKS, says: TURN_ON, status: "failed" },
  ])(
    "says how to allow an app that $status",
    async ({ left, says, status }) => {
      mocks.apps.mockResolvedValue({
        apps: [
          {
            asksMacos: true,
            authKind: "none",
            bundled: true,
            connection: { status, updatedAt: 1 },
            endpoint: "reminders",
            hasCredential: false,
            keys: [],
            name: "Reminders",
            runs: "Instrument's own server for Reminders",
            slug: "outlook",
            status,
            type: "mcp-local",
          },
        ],
      });
      renderCard(undefined, {
        kind: "run",
        name: "Reminders",
        slug: "outlook",
        state: "asked",
      });

      await waitFor(() => {
        expect(reads()).toContain(says);
      });
      expect(reads()).not.toContain(left);
      expect(reads().join("\n")).not.toContain("own server");
    },
  );
});

describe("the card for a Mac app whose folder macOS keeps closed", () => {
  it("says the Mac will ask for the folder, in place of what runs", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          asksForFolder: true,
          asksMacos: false,
          authKind: "none",
          bundled: true,
          connection: { status: "needs-approval", updatedAt: 1 },
          endpoint: "apple-messages",
          hasCredential: false,
          keys: [],
          name: "Messages",
          runs: "Instrument's own server for Messages",
          slug: "apple-messages",
          status: "needs-approval",
          type: "mcp-local",
        },
      ],
    });
    renderCard(undefined, {
      kind: "run",
      name: "Messages",
      slug: "apple-messages",
      state: "asked",
    });

    await waitFor(() => {
      expect(reads()).toContain("Your Mac will ask you to confirm the folder.");
    });
    expect(reads().join("\n")).not.toContain("own server");
  });
});

describe("the card for an app that takes several keys", () => {
  const datadog = (
    keys: { endsIn?: string; isSaved: boolean; label: string }[],
    connection: { keyRefused?: boolean; status: "failed" | "needs-key" },
  ) => ({
    apps: [
      {
        authKind: "keys",
        connection: { ...connection, updatedAt: 1 },
        credentialOrigin: "https://api.datadoghq.com",
        endpoint: "https://api.datadoghq.com/api",
        hasCredential: keys.some((key) => key.isSaved),
        keys,
        name: "Datadog",
        slug: "outlook",
        status: connection.status,
        type: "api",
      },
    ],
  });
  const show = () => {
    renderCard(undefined, {
      kind: "key",
      name: "Datadog",
      slug: "outlook",
      state: "asked",
    });
  };
  const saveButton = () => screen.getByRole("button", { name: "Save" });

  it("asks for each by the service's name for it, and saves them together", async () => {
    mocks.setCredential.mockResolvedValue(undefined);
    mocks.apps.mockResolvedValue(
      datadog(
        [
          { isSaved: false, label: "API key" },
          { isSaved: false, label: "Application key" },
        ],
        { status: "needs-key" },
      ),
    );
    show();

    const first = await screen.findByPlaceholderText("Paste the API key");
    const second = screen.getByPlaceholderText("Paste the application key");
    expect(screen.getByText(/Sent only to/)).toBeTruthy();
    fireEvent.change(first, { target: { value: "one" } });
    expect(saveButton()).toHaveProperty("disabled", true);
    fireEvent.keyDown(first, { key: "Enter" });
    expect(document.activeElement).toBe(second);
    fireEvent.change(second, { target: { value: "two" } });
    fireEvent.keyDown(second, { key: "Enter" });

    await waitFor(() => {
      expect(mocks.setCredential.mock.calls[0]?.[0]).toMatchObject({
        keys: [
          { label: "API key", value: "one" },
          { label: "Application key", value: "two" },
        ],
        origin: "https://api.datadoghq.com",
      });
    });
  });

  it("opens both again once refused, and sends only the one pasted", async () => {
    mocks.setCredential.mockResolvedValue(undefined);
    mocks.apps.mockResolvedValue(
      datadog(
        [
          { endsIn: "4f2a", isSaved: true, label: "API key" },
          { endsIn: "91cd", isSaved: true, label: "Application key" },
        ],
        { keyRefused: true, status: "failed" },
      ),
    );
    show();

    expect(
      await screen.findByText("Datadog didn’t accept these keys."),
    ).toBeTruthy();
    expect(saveButton()).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByPlaceholderText("Saved key ends in 91cd"), {
      target: { value: "two" },
    });
    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(mocks.setCredential.mock.calls[0]?.[0]).toMatchObject({
        keys: [{ label: "Application key", value: "two" }],
      });
    });
  });
});

describe("the card for one app", () => {
  it("is one box titled with the app, leading with the person's own browser", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    renderCard();

    const own = await screen.findByRole("button", {
      name: "Sign in",
    });
    expect(own.getAttribute("data-variant")).toBe("brand");
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect Outlook",
        "So I can read your mail.",
        "[Not now]",
        "[Sign in]",
        "[]",
      ]
    `);
  });

  it("opens a key's field by itself, with no press to get to it", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-key" }));
    renderCard(undefined, {
      kind: "key",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    expect(
      await screen.findByPlaceholderText("Paste the Outlook key"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add key" })).toBeNull();
    expect(await screen.findByText(/Sent only to/)).toBeTruthy();
  });

  it("numbers making a key where it is made and pasting it, in the service's word for it", async () => {
    const [app] = outlook({ status: "needs-key" }).apps;
    mocks.apps.mockResolvedValue({
      apps: [
        {
          ...app,
          authKind: "bearer",
          keyHelp: {
            keyName: "token",
            page: "https://outlook.example/tokens/new",
            steps: "Generate the token and copy it.",
          },
        },
      ],
    });
    renderCard(undefined, {
      kind: "key",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    await screen.findByPlaceholderText("Paste the Outlook token");
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect Outlook",
        "So I can read your mail.",
        "1",
        "Create a token on Outlook.",
        "Generate the token and copy it.",
        "2",
        "Copy it and paste it here.",
        "Sent only to graph.microsoft.com.",
        "[Create token]",
        "[Save]",
        "[Not now]",
      ]
    `);
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(openPage.mock.calls[0]?.[0]).toBe(
      "https://outlook.example/tokens/new",
    );
  });

  // A key an app on this computer shows in its own settings is made on no
  // page, so there is nothing to open: the field, in the app's word for it.
  it("asks for a key made on no page by its name, with no page to open", async () => {
    const [app] = outlook({ status: "needs-key" }).apps;
    mocks.apps.mockResolvedValue({
      apps: [{ ...app, authKind: "env", keyHelp: { keyName: "token" } }],
    });
    renderCard(undefined, {
      kind: "key",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    await screen.findByPlaceholderText("Paste the Outlook token");
    expect(screen.queryByRole("button", { name: "Create token" })).toBeNull();
  });

  it("says an app with no sign-in is being tested, and offers nothing to press", async () => {
    const [app] = outlook({ status: "needs-sign-in" }).apps;
    mocks.apps.mockResolvedValue({ apps: [{ ...app, authKind: "none" }] });
    renderCard(undefined, {
      kind: "none",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    expect(await screen.findByText(/doesn’t need a sign-in/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
  });

  it.each([
    ["a key", "needs-key", "sign-in", "[Save]"],
    ["a sign-in", "needs-sign-in", "key", "[Sign in]"],
  ] as const)(
    "asks for %s once the app is set up to take one",
    async (_, status, kind, button) => {
      mocks.apps.mockResolvedValue(outlook({ status }));
      renderCard(undefined, {
        kind,
        name: "Outlook",
        slug: "outlook",
        state: "asked",
      });

      await waitFor(() => {
        expect(reads()).toContain(button);
      });
      expect(screen.queryAllByLabelText("Outlook key")).toHaveLength(
        status === "needs-key" ? 1 : 0,
      );
    },
  );

  it("says nothing of an app asked for by its site and set up another way", () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    const { container } = renderCard(undefined, {
      name: "Outlook",
      slug: "outlook",
      state: "connected",
      url: "https://outlook.office.com",
    });
    expect(container.textContent).toBe("");
  });

  it("keeps the reason on an app asked for together with its site", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    renderCard(undefined, {
      apps: [
        { kind: "sign-in", name: "Outlook", slug: "outlook", state: "asked" },
        {
          name: "Outlook",
          slug: "outlook",
          state: "connected",
          url: "https://outlook.office.com",
        },
      ],
    });
    expect(await screen.findByText("So I can read your mail.")).toBeDefined();
  });

  it("becomes a line once connected, which opens the app's page beside the chat", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          ...outlook({ status: "needs-sign-in" }).apps[0],
          connection: {
            account: "you@example.com",
            status: "connected",
            updatedAt: 1,
          },
          status: "connected",
        },
      ],
    });
    const { openScreen } = renderCard("2026-10-29-connect");

    fireEvent.click(
      await screen.findByRole("button", { name: "Connected Outlook" }),
    );
    expect(document.querySelector(".chat-box")).toBeNull();
    expect(openScreen).toHaveBeenCalledWith("/apps/outlook", {
      from: { chat: "2026-10-29-connect", kind: "chat" },
      gesture: "split",
    });
  });
});

describe("the key card of an app with a site to sign in on", () => {
  const recipeBox = {
    kind: "key",
    name: "Recipe Box",
    slug: "recipe-box",
    state: "asked",
  } as const;

  beforeEach(() => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          authKind: "bearer",
          connection: { status: "needs-key", updatedAt: 1 },
          credentialOrigin: "https://recipes.example.com",
          endpoint: "https://recipes.example.com/api",
          keys: [{ isSaved: false }],
          name: "Recipe Box",
          slug: "recipe-box",
          status: "needs-key",
          type: "api",
          unlisted: true,
        },
      ],
    });
  });

  it("offers its site beside the key, whose field stays until Done", async () => {
    mocks.siteInsteadOfKey.mockResolvedValue("https://recipes.example.com");
    openPage.mockReturnValue("tab-1");
    renderCard("chat-1", recipeBox);

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign in on its site" }),
    );
    expect(openPage).toHaveBeenCalledWith("https://recipes.example.com");
    await screen.findByRole("button", { name: "Done" });
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect Recipe Box",
        "So I can read your mail.",
        "Waiting for you",
        "This address isn’t listed for Recipe Box in the app directory.",
        "Sent only to recipes.example.com.",
        "[Save]",
        "[Not now]",
        "[Done]",
      ]
    `);
    expect(
      screen.getByPlaceholderText("Paste the Recipe Box key"),
    ).toBeTruthy();
  });

  it("offers it for an MCP server too", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          authKind: "bearer",
          connection: { status: "needs-key", updatedAt: 1 },
          credentialOrigin: "https://mcp.recipes.example.com",
          endpoint: "https://mcp.recipes.example.com/mcp",
          keys: [{ isSaved: false }],
          name: "Recipe Box",
          slug: "recipe-box",
          status: "needs-key",
          type: "mcp",
        },
      ],
    });
    mocks.siteInsteadOfKey.mockResolvedValue("https://recipes.example.com");
    renderCard("chat-1", recipeBox);

    expect(
      await screen.findByRole("button", { name: "Sign in on its site" }),
    ).toBeTruthy();
  });

  it("offers no site where none answers", async () => {
    renderCard("chat-1", recipeBox);

    await waitFor(() => {
      expect(mocks.siteInsteadOfKey).toHaveBeenCalled();
    });
    await settled();
    expect(
      screen.queryByRole("button", { name: "Sign in on its site" }),
    ).toBeNull();
  });
});

describe("a web app's row", () => {
  it("has one button until its site is open, then Done, and a way back to the page once that is out of sight", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }, "web"));
    mocks.markWebSignedIn.mockResolvedValue(undefined);
    openPage.mockReturnValue("tab-1");
    const { store } = renderCard("chat-1", {
      kind: "sign-in",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    await screen.findByRole("button", { name: "Sign in" });
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect Outlook",
        "So I can read your mail.",
        "[Not now]",
        "[Sign in]",
      ]
    `);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(openPage).toHaveBeenCalledWith("https://outlook.office.com");
    await screen.findByRole("button", { name: "Done" });
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect Outlook",
        "So I can read your mail.",
        "Waiting for you",
        "[Not now]",
        "[Done]",
      ]
    `);
    // Done came up where Sign in was pressed, so a double-click lands on it.
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    // A press that is taken reaches main a few microtasks later.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(mocks.markWebSignedIn).not.toHaveBeenCalled();

    act(() => {
      store.set(seedWindowTabsAtom, {
        ...store.get(windowTabsAtom),
        activeByGroup: { g: "tab-other" },
        tabs: [
          ...store.get(windowTabsAtom).tabs,
          { group: "g", id: "tab-other", kind: "page", openedAt: 2 },
        ],
      });
    });
    // Shows the page that is open rather than opening another.
    fireEvent.click(screen.getByRole("button", { name: "Show page" }));
    expect(showTab).toHaveBeenCalledWith("tab-1");
    expect(openPage).toHaveBeenCalledTimes(1);

    const done = screen.getByRole("button", { name: "Done" });
    const later = createEvent.click(done);
    Object.defineProperty(later, "timeStamp", {
      value: later.timeStamp + 1000,
    });
    fireEvent(done, later);
    await waitFor(
      () => {
        expect(mocks.markWebSignedIn.mock.calls[0]?.[0]).toEqual({
          chatId: "chat-1",
          slug: "outlook",
        });
      },
      { interval: 1 },
    );
  });
});

describe("the card asking to send an app's saved key further", () => {
  const OWN = "https://api.shelfmark.example";
  const UPLOADS = "https://uploads.shelfmark.example";
  const CHAT = "2026-12-01-loan-slips";
  const shelfmark = (extra: object = {}) => ({
    apps: [
      {
        authKind: "bearer",
        connection: { status: "connected", updatedAt: 1 },
        credentialHosts: [UPLOADS],
        credentialOrigin: OWN,
        endpoint: OWN,
        hasCredential: true,
        keyHelp: { keyName: "access token" },
        keys: [{ isSaved: true }],
        name: "Shelfmark",
        slug: "shelfmark",
        status: "connected",
        type: "api",
        ...extra,
      },
    ],
  });
  /** The chat's card as the computer that asked wrote it. */
  const asked = (extra: object = {}, row: object = {}) => ({
    answerable: true,
    apps: [
      {
        hosts: [UPLOADS],
        name: "Shelfmark",
        slug: "shelfmark",
        standing: "waiting",
        ...row,
      },
    ],
    askedAt: new Date(1),
    askers: [],
    computer: "Studio Mac",
    device: "dev_0WNER000",
    here: true,
    id: "ask-1",
    kind: "sign-in",
    live: true,
    messageId: StoreId.newMessageId(),
    partId: PART_ID,
    ...extra,
  });
  const show = (hosts = [UPLOADS]) =>
    renderCard(CHAT, {
      hosts,
      kind: "key",
      name: "Shelfmark",
      slug: "shelfmark",
      state: "asked",
    });

  it("asks about the address alone, with nothing to paste, and allows it for the key the card found", async () => {
    mocks.apps.mockResolvedValue(shelfmark());
    mocks.signIn.mockResolvedValue(asked());
    mocks.allowKeyHosts.mockResolvedValue(undefined);
    show();

    await waitFor(() => {
      expect(reads()).toEqual([
        "Send your Shelfmark access token to uploads.shelfmark.example?",
        "So I can read your mail.",
        "[Not now]",
        "[Allow]",
      ]);
    });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => {
      expect(mocks.allowKeyHosts.mock.calls[0]?.[0]).toEqual({
        chatId: CHAT,
        hosts: [UPLOADS],
        origin: OWN,
        slug: "shelfmark",
      });
    });
  });

  it("turns down the address and never the app on Not now", async () => {
    mocks.apps.mockResolvedValue(shelfmark());
    mocks.signIn.mockResolvedValue(asked());
    mocks.dismiss.mockResolvedValue(undefined);
    show();

    await screen.findByRole("button", { name: "Allow" });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(mocks.dismiss.mock.calls.map(([input]) => input)).toEqual([
        { hosts: [UPLOADS], slug: "shelfmark" },
      ]);
    });
  });

  it("names each address whole, and says which the directory does not list", async () => {
    const long =
      "https://shelfmark.example.regional-media-ingest.storage-gateway.example:8443";
    mocks.apps.mockResolvedValue(
      shelfmark({
        keyHelp: undefined,
        keys: [{ isSaved: true }, { isSaved: true }],
      }),
    );
    mocks.signIn.mockResolvedValue(asked({}, { hosts: [UPLOADS, long] }));
    show([UPLOADS, long]);

    await waitFor(() => {
      expect(reads().slice(0, 3)).toEqual([
        "Send your Shelfmark keys to uploads.shelfmark.example and shelfmark.example.regional-media-ingest.storage-gateway.example:8443?",
        "So I can read your mail.",
        "shelfmark.example.regional-media-ingest.storage-gateway.example:8443 isn’t listed for Shelfmark in the app directory.",
      ]);
    });
  });

  it("leaves a line once the key goes to every address asked for, and stays up for one it does not go to", async () => {
    mocks.signIn.mockResolvedValue(asked());
    mocks.apps.mockResolvedValue(shelfmark({ keyHosts: [UPLOADS] }));
    const { unmount } = show();
    expect(
      await screen.findByText(
        "Your Shelfmark access token can be sent to uploads.shelfmark.example",
      ),
    ).toBeTruthy();
    unmount();

    show([UPLOADS, "https://files.shelfmark.example"]);
    expect(await screen.findByRole("button", { name: "Allow" })).toBeTruthy();
  });

  it.each([
    ["it was turned down", {}, { standing: "declined" }],
    ["no key is saved any more", { keys: [{ isSaved: false }] }, {}],
  ])("leaves nothing once %s", async (_, app, row) => {
    mocks.apps.mockResolvedValue(shelfmark(app));
    mocks.signIn.mockResolvedValue(asked({ live: false }, row));
    show();

    await settled();
    await waitFor(() => {
      expect(screen.queryByText(/Shelfmark/)).toBeNull();
    });
  });

  it("is a row of its own beside an app to connect, which the card is named for", async () => {
    mocks.apps.mockResolvedValue({
      apps: [...shelfmark().apps, ...outlook({ status: "needs-sign-in" }).apps],
    });
    mocks.signIn.mockResolvedValue(asked());
    mocks.dismiss.mockResolvedValue(undefined);
    renderCard(CHAT, {
      apps: [
        { kind: "sign-in", name: "Outlook", slug: "outlook", state: "asked" },
        {
          hosts: [UPLOADS],
          kind: "key",
          name: "Shelfmark",
          slug: "shelfmark",
          state: "asked",
        },
      ],
    });

    expect(await screen.findByText("Connect Outlook")).toBeTruthy();
    expect(
      screen.getByText(
        "Send your Shelfmark access token to uploads.shelfmark.example",
      ),
    ).toBeTruthy();
    const [, skip] = screen.getAllByRole("button", { name: "Skip" });
    if (skip) {
      fireEvent.click(skip);
    }
    await waitFor(() => {
      expect(mocks.dismiss.mock.calls.map(([input]) => input)).toEqual([
        { hosts: [UPLOADS], slug: "shelfmark" },
      ]);
    });
  });

  it.each([
    ["turned down", [UPLOADS], []],
    ["not answered", undefined, ["Skip", "Allow"]],
  ])(
    "reads an address %s once the card up again is another row's alone",
    async (_, declinedHosts, buttons) => {
      mocks.apps.mockResolvedValue({
        apps: [
          ...shelfmark({
            connection: { declinedHosts, status: "connected", updatedAt: 1 },
          }).apps,
          ...outlook({ status: "needs-sign-in" }).apps,
        ],
      });
      mocks.signIn.mockResolvedValue(
        asked({
          apps: [{ name: "Outlook", slug: "outlook", standing: "waiting" }],
        }),
      );
      renderCard(CHAT, {
        apps: [
          { kind: "sign-in", name: "Outlook", slug: "outlook", state: "asked" },
          {
            hosts: [UPLOADS],
            kind: "key",
            name: "Shelfmark",
            slug: "shelfmark",
            state: "asked",
          },
        ],
      });

      const line = await screen.findByText(/^Send your Shelfmark access token/);
      await waitFor(() => {
        expect(
          [
            ...(line.parentElement?.parentElement?.querySelectorAll("button") ??
              []),
          ].map((button) => button.textContent),
        ).toEqual(buttons);
      });
      expect(screen.queryAllByText("Skipped")).toHaveLength(
        buttons.length === 0 ? 1 : 0,
      );
    },
  );

  it("says on another computer where it can be allowed, with only Not now", async () => {
    mocks.apps.mockResolvedValue(shelfmark());
    mocks.signIn.mockResolvedValue(asked({ here: false }));
    show();

    await waitFor(() => {
      expect(reads()).toEqual([
        "Send your Shelfmark access token to uploads.shelfmark.example?",
        "So I can read your mail.",
        "Not allowed yet",
        "You can allow it on Studio Mac.",
        "[Not now]",
      ]);
    });
  });
});

describe("a key pasted over a saved one", () => {
  it.each([
    [
      "refused",
      "Outlook didn’t accept this key, so Instrument kept the old one.",
    ],
    ["failed", "Instrument couldn’t check this key, so it kept the old one."],
  ])("says the old one was kept when %s", async (outcome, line) => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-key" }));
    mocks.setCredential.mockResolvedValue({ outcome });
    renderCard(undefined, {
      kind: "key",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    const field = await screen.findByLabelText("Outlook key");
    fireEvent.change(field, { target: { value: "n3w" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(line)).toBeTruthy();
    expect(field).toHaveProperty("value", "");
  });
});

describe("a web app's row while the chat waits on it", () => {
  /** The chat's sign-in for Outlook as this computer wrote it. */
  const outlookAsk = (live: boolean) => ({
    answerable: true,
    apps: [{ name: "Outlook", slug: "outlook", standing: "waiting" }],
    askedAt: new Date(1),
    askers: [],
    computer: "Studio Mac",
    device: "dev_0WNER000",
    here: true,
    id: "ask-1",
    kind: "sign-in",
    live,
    messageId: StoreId.newMessageId(),
    partId: PART_ID,
  });

  it("takes the tab the agent opened on the site as the sign-in page, its row plain until Sign in shows that tab", async () => {
    agentTabUrl = "https://outlook.office.com/mail/";
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }, "web"));
    mocks.signIn.mockResolvedValue(outlookAsk(true));
    const { store } = renderCard("chat-1", {
      kind: "sign-in",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    await waitFor(() => {
      expect(
        store
          .get(windowTabsAtom)
          .tabs.filter((tab) => tab.signIn !== undefined)
          .map((tab) => [tab.id, tab.signIn?.slug]),
      ).toEqual([["tab-agent", "outlook"]]);
    });
    expect(reads()).toEqual([
      "Connect Outlook",
      "So I can read your mail.",
      "[Not now]",
      "[Sign in]",
    ]);
    expect(showTab).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("button", { name: "Done" });
    expect(showTab).toHaveBeenCalledWith("tab-agent");
    expect(openPage).not.toHaveBeenCalled();
  });

  it("leaves the tab with the row whose Sign in was pressed, where two are on one site", async () => {
    const web = (slug: string, name: string) => ({
      connection: { status: "needs-sign-in", updatedAt: 1 },
      endpoint: `https://${slug}.harbor-office.example`,
      keys: [],
      name,
      signIn: `https://${slug}.harbor-office.example/login`,
      slug,
      status: "needs-sign-in",
      type: "web",
    });
    const both = [web("files", "Files"), web("dates", "Dates")];
    agentTabUrl = "https://accounts.harbor-office.example/";
    mocks.apps.mockResolvedValue({ apps: both });
    mocks.signIn.mockResolvedValue({
      ...outlookAsk(true),
      apps: both.map(({ name, slug }) => ({ name, slug, standing: "waiting" })),
    });
    const { store } = renderCard("chat-1", {
      apps: both.map(({ name, signIn, slug }) => ({
        kind: "web",
        name,
        slug,
        state: "asked",
        url: signIn,
      })),
    });
    const markedFor = () =>
      store
        .get(windowTabsAtom)
        .tabs.flatMap((tab) => (tab.signIn ? [tab.signIn.slug] : []));
    await waitFor(() => {
      expect(markedFor()).toHaveLength(1);
    });
    let changes = 0;
    store.sub(windowTabsAtom, () => {
      changes += 1;
      // Two rows taking the tab from each other never settle by themselves.
      if (changes > 20) {
        throw new Error("The rows keep taking the tab from each other");
      }
    });

    // The first row, then the other, whose Sign in is the one left.
    for (const slug of ["files", "dates"]) {
      const [signIn] = screen.getAllByRole("button", { name: /^Sign in/ });
      fireEvent.click(signIn!);
      await settled();
      expect(markedFor()).toEqual([slug]);
    }
    expect(changes).toBeLessThan(5);
  });

  it("leaves the tab alone once the chat no longer waits on the card", async () => {
    agentTabUrl = "https://outlook.office.com/mail/";
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }, "web"));
    mocks.signIn.mockResolvedValue(outlookAsk(false));
    const { store } = renderCard("chat-1", {
      kind: "sign-in",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    await screen.findByRole("button", { name: "Sign in" });
    expect(
      store.get(windowTabsAtom).tabs.filter((tab) => tab.signIn !== undefined),
    ).toEqual([]);
  });

  it("keeps its title and sign-in once written past, without Not now", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }, "web"));
    mocks.signIn.mockResolvedValue(outlookAsk(false));
    renderCard("chat-1", {
      kind: "sign-in",
      name: "Outlook",
      slug: "outlook",
      state: "asked",
    });

    await screen.findByRole("button", { name: "Sign in" });
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect Outlook",
        "So I can read your mail.",
        "[Sign in]",
      ]
    `);
  });
});

describe("how a sign-in ended", () => {
  const START = ["[Not now]", "[Sign in]", "[]"];
  const HEAD = ["Connect Outlook", "So I can read your mail."];
  it.each([
    ["stopped, back to the start", { status: "needs-sign-in" }, [], START],
    [
      "timed out, back to the start with a line",
      { ended: "expired", error: "lapsed", status: "needs-sign-in" },
      ["That sign-in timed out."],
      START,
    ],
    [
      "failed, another try or Instrument",
      { error: "HTTP 500: registration failed", status: "failed" },
      ["Outlook didn’t connect."],
      ["[Not now]", "[Fix with Instrument]", "[Try again]", "[]"],
    ],
    [
      "refused, only Instrument",
      { ended: "refused", error: "access_denied", status: "failed" },
      ["Direct connections aren’t available for Outlook."],
      ["[Not now]", "[Fix with Instrument]"],
    ],
  ] as const)("%s", async (_, connection, line, buttons) => {
    mocks.apps.mockResolvedValue(outlook(connection));
    renderCard();

    await waitFor(
      () => {
        expect(reads()).toEqual([...HEAD, ...line, ...buttons]);
      },
      { interval: 1 },
    );
  });

  it("never shows the service's own words, which go to the agent", async () => {
    mocks.apps.mockResolvedValue(
      outlook({
        ended: "refused",
        error: "access_denied: AADSTS65001: not consented",
        status: "failed",
      }),
    );
    renderCard();

    await screen.findByText("Direct connections aren’t available for Outlook.");
    expect(screen.queryByText(/AADSTS65001/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
  });

  it("sends the chat a message for another way, and says it is being looked for", async () => {
    mocks.apps.mockResolvedValue(
      outlook({ ended: "refused", error: "access_denied", status: "failed" }),
    );
    const { ask } = renderCard("chat-1");

    fireEvent.click(
      await screen.findByRole("button", { name: "Fix with Instrument" }),
    );
    expect(ask.mock.calls[0]?.[0]).toMatchInlineSnapshot(
      `"[Outlook](instrument://app/outlook) didn’t connect. Look for another way to connect it."`,
    );
    expect(
      await screen.findByText("Looking for another way to connect"),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Fix with Instrument" }),
    ).toBeNull();
  });

  it.each([
    ["signed-in", "app"],
    ["signed-out", "external"],
  ] as const)(
    "with the site last seen %s here, Sign in goes to the %s browser",
    async (state, opensIn) => {
      mocks.apps.mockResolvedValue(
        outlook({
          site: { at: 1, by: "person", state },
          status: "needs-sign-in",
        }),
      );
      mocks.startOAuth.mockResolvedValue({
        status: "started",
        url: "https://login.example",
      });
      renderCard();

      await screen.findByRole("button", { name: "Sign in" });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(
        () => {
          expect(mocks.startOAuth).toHaveBeenCalled();
        },
        { interval: 1 },
      );
      expect(mocks.startOAuth.mock.calls[0]?.[0]).toMatchObject({ opensIn });
    },
  );

  it("sends another try after a failure to the user's own browser", async () => {
    mocks.apps.mockResolvedValue(
      outlook({ error: "HTTP 500", status: "failed" }),
    );
    mocks.startOAuth.mockResolvedValue({
      status: "started",
      url: "https://login.example",
    });
    renderCard();

    // Looked up again at the click: the row can draw again after the button
    // first appears, leaving an earlier lookup detached.
    await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(
      () => {
        expect(mocks.startOAuth).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    expect(mocks.startOAuth.mock.calls[0]?.[0]).toMatchObject({
      opensIn: "external",
    });
    expect(openPage).not.toHaveBeenCalled();
    // The failure stays until it is answered, but the row is waiting now.
    expect(
      await screen.findByText("Finish signing in with Safari"),
    ).toBeTruthy();
  });
});

const GOOGLE = [
  ["drive", "Google Drive"],
  ["docs", "Google Docs"],
  ["gmail", "Gmail"],
] as const;

/** The Google apps as the Apps list draws them, each status as given. */
function google(statuses: Record<string, string>) {
  return {
    apps: GOOGLE.map(([slug, name]) => {
      const status = statuses[slug] ?? "needs-sign-in";
      return {
        authKind: "oauth",
        connection: {
          ...(status === "connected" ? { account: "you@example.com" } : {}),
          status,
          updatedAt: 1,
        },
        credentialOrigin: `https://${slug}.example.com`,
        endpoint: `https://${slug}.example.com/mcp`,
        hasCredential: false,
        keys: [{ isSaved: false }],
        name,
        slug,
        status,
        type: "mcp",
      };
    }),
  };
}

function renderGroupCard(
  /** Results for apps the call named that got no row. */
  more: { message: string; slug: string; state: "failure" }[] = [],
) {
  const window = {
    ask: vi.fn(),
    browser: {} as BrowserTabsHandle,
    chatId: ChatIdSchema.parse("2026-10-27-google"),
    openPage,
    openPath: vi.fn(),
    openScreen: vi.fn(),
    showTab,
  } satisfies WindowContextValue;
  return renderWithProviders(
    <WindowContext.Provider value={window}>
      <ToolConnectApp
        part={{
          input: {
            reason: "So I can read your files and email.",
            slugs: GOOGLE.map(([slug]) => slug),
          },
          metadata: {
            createdAt: new Date(1),
            endedAt: new Date(2),
            id: PART_ID,
            messageId: StoreId.newMessageId(),
            sessionId: StoreId.newSessionId(),
          },
          output: {
            apps: [
              ...GOOGLE.map(([slug, name]) => ({
                kind: "sign-in" as const,
                name,
                slug,
                state: "asked" as const,
              })),
              ...more,
            ],
          },
          state: "output-available",
          toolCallId: "call-2",
          type: "tool-connect_app",
        }}
      />
    </WindowContext.Provider>,
  );
}

describe("the card asking for several apps", () => {
  it("marks what is connected, lights the next sign-in, and offers to skip the rest", async () => {
    mocks.apps.mockResolvedValue(google({ drive: "connected" }));
    renderGroupCard();

    await screen.findByText("Signed in as you@example.com");
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect 3 apps",
        "So I can read your files and email.",
        "Google Drive",
        "Signed in as you@example.com",
        "Google Docs",
        "Gmail",
        "[Open]",
        "[Skip]",
        "[Sign in]",
        "[]",
        "[Skip]",
        "[Sign in]",
        "[]",
        "[Skip the rest]",
      ]
    `);
  });

  it("shows every row's sign-in and Skip from the start, with no row to press", async () => {
    mocks.apps.mockResolvedValue(google({}));
    renderGroupCard();

    await screen.findByRole("button", { name: "Not now" });
    expect(screen.queryByRole("button", { name: "Gmail" })).toBeNull();
    expect(
      screen
        .getAllByRole("button", { name: "Sign in" })
        .map((button) => button.getAttribute("data-variant")),
    ).toEqual(["brand", "secondary", "secondary"]);
    expect(screen.getAllByRole("button", { name: "Skip" })).toHaveLength(3);
  });

  it("opens a key's field from its row's Add key, which stays where it was, off", async () => {
    mocks.apps.mockResolvedValue({
      apps: [...outlook({ status: "needs-key" }).apps, ...google({}).apps],
    });
    renderCard(undefined, {
      apps: [
        { kind: "key", name: "Outlook", slug: "outlook", state: "asked" },
        { kind: "sign-in", name: "Gmail", slug: "gmail", state: "asked" },
      ],
    });

    fireEvent.click(await screen.findByRole("button", { name: "Add key" }));
    expect(
      await screen.findByPlaceholderText("Paste the Outlook key"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add key" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("skips one app with its row's Skip", async () => {
    mocks.apps.mockResolvedValue(google({}));
    mocks.dismiss.mockResolvedValue(undefined);
    renderGroupCard();

    const [, docs] = await screen.findAllByRole("button", { name: "Skip" });
    fireEvent.click(docs as HTMLElement);
    await waitFor(
      () => {
        expect(mocks.dismiss).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    expect(mocks.dismiss.mock.calls[0]?.[0]).toEqual({ slug: "docs" });
  });

  it("leaves out the reason when an app it may name is not on the card", async () => {
    mocks.apps.mockResolvedValue(google({}));
    renderGroupCard([
      {
        message: "This chat hasn't opened figma.com yet.",
        slug: "figma",
        state: "failure",
      },
    ]);

    await screen.findByRole("button", { name: "Not now" });
    expect(
      screen.queryByText("So I can read your files and email."),
    ).toBeNull();
  });

  it("skips every app still open with Skip the rest", async () => {
    mocks.apps.mockResolvedValue(google({ drive: "connected" }));
    mocks.dismiss.mockResolvedValue(undefined);
    renderGroupCard();

    await screen.findByText("Signed in as you@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Skip the rest" }));
    await waitFor(
      () => {
        expect(mocks.dismiss).toHaveBeenCalledTimes(2);
      },
      { interval: 1 },
    );
    expect(mocks.dismiss.mock.calls.map(([input]) => input.slug)).toEqual([
      "docs",
      "gmail",
    ]);
  });

  it("leaves a line for each connected app once every one is answered, and nothing for the skipped", async () => {
    mocks.apps.mockResolvedValue(
      google({ docs: "declined", drive: "connected", gmail: "connected" }),
    );
    renderGroupCard();

    await screen.findByText("Connected Google Drive");
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Connected Google Drive", "Connected Gmail"]);
    expect(screen.queryByText(/Google Docs/)).toBeNull();
    expect(document.querySelector(".chat-box")).toBeNull();
  });

  it("signs in to a skipped app, while another is left to answer, on behalf of its chat, so the chat hears it", async () => {
    mocks.apps.mockResolvedValue(
      google({ docs: "declined", drive: "connected" }),
    );
    mocks.startOAuth.mockResolvedValue({
      status: "started",
      url: "https://login.example",
    });
    renderGroupCard();

    await screen.findByText("Skipped");
    const [skipped] = screen.getAllByRole("button", { name: "Sign in" });
    if (!skipped) {
      throw new Error("no sign-in on the skipped row");
    }
    fireEvent.click(skipped);
    await waitFor(
      () => {
        expect(mocks.startOAuth).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    expect(mocks.startOAuth.mock.calls[0]?.[0]).toMatchObject({
      chatId: "2026-10-27-google",
      slug: "docs",
    });
  });

  it.each([
    ["Sign in with Safari", "external", "Finish signing in with Safari"],
    ["Sign in Here", "app", "Finish signing in on the page that opened"],
  ])(
    "%s opens there and says where the wait is",
    async (name, opensIn, line) => {
      mocks.apps.mockResolvedValue(
        google({ docs: "connected", drive: "connected" }),
      );
      mocks.startOAuth.mockResolvedValue({
        status: "started",
        url: "https://login.example",
      });
      renderGroupCard();

      fireEvent.pointerDown(
        await screen.findByRole("button", { name: "Other ways to sign in" }),
        { button: 0, ctrlKey: false },
      );
      fireEvent.click(await screen.findByRole("menuitem", { name }));
      expect(await screen.findByText(line)).toBeDefined();
      expect(mocks.startOAuth.mock.calls[0]?.[0]).toMatchObject({
        opensIn,
        slug: "gmail",
      });
    },
  );
});

describe("a sign-in card another computer put up", () => {
  /** The call's sign-in as the asking computer, "Studio Mac", last wrote it. */
  const asked = (extra: object = {}) => ({
    answerable: true,
    apps: [{ name: "Outlook", slug: "outlook", standing: "waiting" }],
    askedAt: new Date(1),
    askers: [],
    computer: "Studio Mac",
    device: "dev_0WNER000",
    here: false,
    id: "ask-1",
    kind: "sign-in",
    live: true,
    messageId: StoreId.newMessageId(),
    partId: PART_ID,
    ...extra,
  });

  it("draws its rows as that computer wrote them, and says Not now from here", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    mocks.signIn.mockResolvedValue(asked());
    mocks.declineSignIn.mockResolvedValue(undefined);
    renderCard("2026-10-31-mail");

    expect(
      await screen.findByText("You can sign in on Studio Mac."),
    ).toBeDefined();
    // Titled as the computer that asked titles it.
    expect(screen.getByText("Sign in to Outlook")).toBeDefined();
    expect(screen.getByText("Not signed in yet")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(
      () => {
        expect(mocks.declineSignIn).toHaveBeenCalledWith(
          { askId: "ask-1", id: "2026-10-31-mail" },
          expect.anything(),
        );
      },
      { interval: 1 },
    );
  });

  // Written past: still that computer's card, so this one never offers to sign in, which would keep the
  // credentials here and wake nobody.
  it("never offers this computer's sign-in once it no longer waits", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    mocks.signIn.mockResolvedValue(
      asked({
        answerable: false,
        live: false,
      }),
    );
    renderCard("2026-10-31-mail");

    expect(await screen.findByText("Not signed in yet")).toBeDefined();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  // The later card shows it, on this computer or another.
  it.each([true, false])(
    "leaves out an app a later card asks for: here %s",
    async (here) => {
      mocks.apps.mockResolvedValue(outlook({ status: "failed" }));
      const ask = asked({
        apps: [
          { name: "Outlook", slug: "outlook", standing: "failed" },
          { name: "OpenAI", slug: "openai", standing: "waiting" },
        ],
        here,
      });
      mocks.signIn.mockResolvedValue({
        ...ask,
        askedAgain: [{ slug: "outlook" }],
      });
      const { container } = renderCard("2026-10-31-mail", {
        apps: [
          { kind: "sign-in", name: "Outlook", slug: "outlook", state: "asked" },
          { kind: "key", name: "OpenAI", slug: "openai", state: "asked" },
        ],
      });
      await waitFor(() => {
        expect(container.textContent).toContain("OpenAI");
      });
      expect(container.textContent).not.toContain("Outlook");
    },
  );

  it("shows no card once a later one asks for its only app", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "failed" }));
    mocks.signIn.mockResolvedValue(
      asked({ askedAgain: [{ slug: "outlook" }], here: true, live: false }),
    );
    const { container } = renderCard("2026-10-31-mail");
    await waitFor(() => {
      expect(mocks.signIn).toHaveBeenCalled();
    });
    // Both reads have answered by the next task.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toBe("");
  });

  it("leaves a line for what connected there once every app is answered", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    mocks.signIn.mockResolvedValue(
      asked({
        answerable: false,
        apps: [
          { name: "Outlook", slug: "outlook", standing: "connected" },
          { name: "Gmail", slug: "gmail", standing: "declined" },
        ],
        live: false,
      }),
    );
    const { container } = renderCard("2026-10-31-mail");

    await screen.findByText("Connected Outlook");
    expect(container.textContent).not.toMatch(/Gmail|Skipped/);
    expect(container.querySelector(".chat-box")).toBeNull();
  });

  // The card was trimmed to the one app the person had not answered, which
  // needs a key, while the call asked a sign-in of its first.
  it("titles a card trimmed to one app by what the call asked of that app", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    mocks.signIn.mockResolvedValue(
      asked({
        apps: [{ name: "OpenAI", slug: "openai", standing: "waiting" }],
      }),
    );
    renderCard("2026-10-31-mail", {
      apps: [
        { kind: "sign-in", name: "Outlook", slug: "outlook", state: "asked" },
        { kind: "key", name: "OpenAI", slug: "openai", state: "asked" },
      ],
    });

    expect(await screen.findByText("OpenAI needs a key")).toBeDefined();
  });

  it("titles an app moved to the web as signing in there", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }, "web"));
    mocks.signIn.mockResolvedValue(asked());
    renderCard("2026-10-31-mail");

    expect(
      await screen.findByText("Sign in to Outlook on the web"),
    ).toBeDefined();
  });

  it("draws nothing while it is not known which computer asked", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    mocks.signIn.mockReturnValue(new Promise(() => {}));
    const { container } = renderCard("2026-10-31-mail");

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
  });

  it("offers this computer's own sign-in on a call it asked", async () => {
    mocks.apps.mockResolvedValue(outlook({ status: "needs-sign-in" }));
    mocks.signIn.mockResolvedValue(asked({ here: true }));
    renderCard("2026-10-31-mail");

    expect(
      await screen.findAllByRole("button", { name: /sign in/i }),
    ).not.toEqual([]);
  });
});

describe("X's row asking for the Grok plan", () => {
  const x = (status: "connected" | "needs-sign-in") => ({
    apps: [
      {
        connection: { status, updatedAt: 1 },
        credentialOrigin: "https://x.com",
        endpoint: "https://x.com",
        hasCredential: false,
        keys: [],
        name: "X",
        plan: "grok",
        signIn: "https://x.com",
        site: "https://x.com",
        slug: "x",
        status,
        type: "web",
      },
    ],
  });
  const show = (chatId?: string) => {
    renderCard(chatId, {
      apps: [
        {
          kind: "web",
          name: "X",
          plan: "grok",
          site: "https://x.com",
          slug: "x",
          state: "asked",
          url: "https://x.com",
        },
      ],
    });
  };
  /** This computer's sign-in for the call, its plan row standing so. */
  const asked = (standing: "declined" | "waiting") => ({
    answerable: true,
    apps: [{ name: "X", plan: "grok", slug: "x", standing }],
    askedAt: new Date(1),
    askers: [],
    computer: "Studio Mac",
    device: "dev_0WNER000",
    here: true,
    id: "ask-1",
    kind: "sign-in",
    live: standing === "waiting",
    messageId: StoreId.newMessageId(),
    partId: PART_ID,
  });

  it("asks for the plan, whatever the site's sign-in", async () => {
    mocks.apps.mockResolvedValue(x("connected"));
    show();

    expect(
      await screen.findByText("Sign in with Grok to search X."),
    ).toBeTruthy();
    expect(screen.queryByText("Connected your Grok subscription")).toBeNull();
  });

  it("folds once a Grok account can search", async () => {
    mocks.apps.mockResolvedValue(x("needs-sign-in"));
    mocks.grok.mockResolvedValue({
      accounts: [{ id: "g1", label: "sam@example.com", state: "signed-in" }],
    });
    show();

    expect(
      await screen.findByText("Connected your Grok subscription"),
    ).toBeTruthy();
  });

  it("turns down the plan alone on Not now", async () => {
    mocks.apps.mockResolvedValue(x("connected"));
    mocks.signIn.mockResolvedValue(asked("waiting"));
    mocks.dismiss.mockResolvedValue(undefined);
    show("2026-11-27-x");

    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));

    await waitFor(() => {
      expect(mocks.dismiss).toHaveBeenCalledWith(
        { plan: "grok", slug: "x" },
        expect.anything(),
      );
    });
  });

  it("reads the plan turned down from the card, whatever the site's sign-in", async () => {
    mocks.apps.mockResolvedValue(x("connected"));
    mocks.signIn.mockResolvedValue(asked("declined"));
    show("2026-11-27-x");

    await settled();
    await waitFor(() => {
      expect(screen.queryByText(/^Connect /)).toBeNull();
    });
  });

  it("names the Grok plan on another computer's card", async () => {
    mocks.apps.mockResolvedValue(x("connected"));
    mocks.signIn.mockResolvedValue({
      ...asked("waiting"),
      here: false,
      live: true,
    });
    show("2026-11-27-x");

    expect(
      await screen.findByText("Connect your Grok subscription"),
    ).toBeTruthy();
  });

  it("says X was removed while another app is left to answer", async () => {
    mocks.apps.mockResolvedValue(google({}));
    renderCard(undefined, {
      apps: [
        {
          kind: "web",
          name: "X",
          plan: "grok",
          site: "https://x.com",
          slug: "x",
          state: "asked",
          url: "https://x.com",
        },
        { kind: "sign-in", name: "Gmail", slug: "gmail", state: "asked" },
      ],
    });

    await screen.findByRole("button", { name: "Skip the rest" });
    expect(reads()).toMatchInlineSnapshot(`
      [
        "Connect X and Gmail",
        "So I can read your mail.",
        "X",
        "This app was removed.",
        "Gmail",
        "[Skip]",
        "[Sign in]",
        "[]",
        "[Skip the rest]",
      ]
    `);
  });

  it("counts no Grok account disabled in Settings, and enables it from the row", async () => {
    mocks.apps.mockResolvedValue(x("needs-sign-in"));
    mocks.grok.mockResolvedValue({
      accounts: [{ id: "g1", label: "sam@example.com", state: "signed-in" }],
    });
    mocks.disabled.mockResolvedValue(["g1"]);
    mocks.setEnabled.mockResolvedValue(undefined);
    show();

    expect(
      await screen.findByText("Your Grok account is disabled."),
    ).toBeTruthy();
    expect(screen.queryByText("Connected your Grok subscription")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));
    await waitFor(() => {
      expect(mocks.setEnabled).toHaveBeenCalledWith(
        { enabled: true, id: "g1" },
        expect.anything(),
      );
    });
  });
});

describe("the card for a further connection of an app", () => {
  const CHAT = "2026-12-01-task-files";
  const base = {
    authKind: "oauth",
    connection: { status: "connected", updatedAt: 1 },
    credentialOrigin: "https://mcp.asana.com",
    endpoint: "https://mcp.asana.com/v2/mcp",
    hasCredential: false,
    keys: [],
    name: "Asana",
    slug: "asana",
    status: "connected",
    type: "mcp",
  };
  const key = (status: "connected" | "needs-key", extra: object = {}) => ({
    ...base,
    authKind: "bearer",
    connection: { status, updatedAt: 1 },
    credentialOrigin: "https://app.asana.com",
    endpoint: "https://app.asana.com/api/1.0",
    keyHelp: {
      keyName: "personal access token",
      page: "https://app.asana.com/0/my-apps",
    },
    keys: [{ isSaved: status === "connected" }],
    slug: "asana.api",
    status,
    type: "api",
    ways: [],
    ...extra,
  });
  const tools = (status: "connected" | "needs-sign-in") => ({
    ...base,
    connection: { status, updatedAt: 1 },
    slug: "asana.tools",
    status,
    ways: [],
  });
  const list = (ways: object[], type = "mcp") => ({
    apps: [{ ...base, type, ways }],
  });
  const row = (kind: "key" | "sign-in", slug = "asana.api") => ({
    kind,
    name: "Asana",
    slug,
    state: "asked" as const,
  });

  it("asks for the key by the service's own name for it, and then says it was added", async () => {
    mocks.apps.mockResolvedValue(list([key("needs-key")]));
    const { unmount } = renderCard(undefined, row("key"));
    expect(
      await screen.findByText("Add your Asana personal access token"),
    ).toBeDefined();
    expect(screen.getByLabelText("Asana personal access token")).toBeDefined();
    unmount();

    mocks.apps.mockResolvedValue(list([key("connected")]));
    const { openScreen } = renderCard(CHAT, row("key"));
    fireEvent.click(
      await screen.findByText("Added your Asana personal access token"),
    );
    expect(openScreen).toHaveBeenCalledWith("/apps/asana", expect.anything());
  });

  it("asks for the direct connection beside the site", async () => {
    mocks.apps.mockResolvedValue(list([tools("needs-sign-in")], "web"));
    const { unmount } = renderCard(undefined, row("sign-in", "asana.tools"));
    await waitFor(() => {
      expect(reads()).toEqual([
        "Add a direct connection to Asana",
        "So I can read your mail.",
        "[Not now]",
        "[Sign in]",
        "[]",
      ]);
    });
    unmount();

    mocks.apps.mockResolvedValue(list([tools("connected")], "web"));
    renderCard(undefined, row("sign-in", "asana.tools"));
    expect(
      await screen.findByText("Added a direct connection to Asana"),
    ).toBeDefined();
  });

  it("names the app once over a row for it and one for its key", async () => {
    mocks.apps.mockResolvedValue({
      apps: [
        {
          ...base,
          connection: { status: "needs-sign-in", updatedAt: 1 },
          status: "needs-sign-in",
          ways: [key("needs-key")],
        },
      ],
    });
    renderCard(undefined, {
      apps: [row("sign-in", "asana"), row("key")],
    });
    expect(await screen.findByText("Connect Asana")).toBeDefined();
    expect(
      await screen.findByText("Asana personal access token"),
    ).toBeDefined();
  });

  it("says the key was removed, and never the app, once it alone is gone", async () => {
    mocks.apps.mockResolvedValue(list([]));
    renderCard(undefined, row("key"));
    expect(await screen.findByText("Asana key was removed")).toBeDefined();
  });

  it("says when its key goes to an address the directory does not list, with no page to make one on", async () => {
    mocks.apps.mockResolvedValue(
      list([
        key("needs-key", {
          credentialOrigin: "https://asana.example.com",
          endpoint: "https://asana.example.com/api",
          keyHelp: undefined,
          unlisted: true,
        }),
      ]),
    );
    renderCard(undefined, row("key"));
    expect(
      await screen.findByText(
        "This address isn’t listed for Asana in the app directory.",
      ),
    ).toBeDefined();
    expect(screen.getByText("asana.example.com")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Create/ })).toBeNull();
  });

  it("reads the same on another computer", async () => {
    mocks.apps.mockResolvedValue(list([key("needs-key")]));
    const asked = {
      answerable: true,
      apps: [{ name: "Asana", slug: "asana.api", standing: "waiting" }],
      askedAt: new Date(1),
      askers: [],
      computer: "Studio Mac",
      device: "dev_0WNER000",
      here: false,
      id: "ask-1",
      kind: "sign-in",
      live: true,
      messageId: StoreId.newMessageId(),
      partId: PART_ID,
    };
    mocks.signIn.mockResolvedValue(asked);
    const { unmount } = renderCard(CHAT, row("key"));
    expect(
      await screen.findByText("Add your Asana personal access token"),
    ).toBeDefined();
    unmount();

    mocks.signIn.mockResolvedValue({
      ...asked,
      apps: [{ name: "Asana", slug: "asana.api", standing: "connected" }],
      live: false,
    });
    renderCard(CHAT, row("key"));
    expect(
      await screen.findByText("Added your Asana personal access token"),
    ).toBeDefined();
  });
});

describe("accounts of one service", () => {
  const gmail = (slug: string, more: object = {}) => ({
    authKind: "oauth",
    credentialOrigin: "https://gmail.example",
    name: "Gmail",
    service: "gmail",
    slug,
    status: "needs-sign-in",
    type: "mcp",
    ...more,
  });
  const row = (slug: string, name = "Gmail") => ({
    kind: "sign-in" as const,
    name,
    slug,
    state: "asked" as const,
  });
  /** The card this computer put up for `slugs`, with the apps as they stand. */
  async function card(
    apps: object[],
    slugs: string[],
    {
      asked = {},
      removed = {},
    }: { asked?: object; removed?: Record<string, string> } = {},
  ) {
    mocks.apps.mockResolvedValue({
      apps,
      commandLines: [],
      invalid: [],
      removed,
    });
    mocks.signIn.mockResolvedValue({
      apps: slugs.map((slug) => ({
        name: "Gmail 2",
        slug,
        standing: "waiting",
        ...asked,
      })),
      here: true,
      live: true,
    });
    const { container } = renderCard("mail-chat", {
      apps: slugs.map((slug) => row(slug, "Gmail 2")),
    });
    await settled();
    await waitFor(() => {
      expect(container.textContent).toMatch(/Gmail/);
    });
    return container.textContent ?? "";
  }
  const connected = { connection: { updatedAt: 1 }, status: "connected" };
  const first = gmail("gmail", {
    ...connected,
    account: "sam@harbordesk.example",
  });

  it("asks for another account of a service that has one, without a number", async () => {
    const text = await card(
      [first, gmail("gmail-2", { neverConnected: true })],
      ["gmail-2"],
      { asked: { another: true } },
    );
    expect(text).toContain("Connect another Gmail account");
    expect(text).not.toContain("Gmail 2");
  });

  it("asks for an account it knows by its name", async () => {
    expect(
      await card(
        [first, gmail("gmail-2", { account: "sam@northwind.example" })],
        ["gmail-2"],
      ),
    ).toContain("Connect Gmail · sam@northwind.example");
  });

  it("counts two at once and tells their rows apart", async () => {
    const text = await card(
      [
        gmail("gmail", { neverConnected: true }),
        gmail("gmail-2", { neverConnected: true }),
      ],
      ["gmail", "gmail-2"],
    );
    expect(text).toContain("Connect 2 Gmail accounts");
    expect(text).toMatch(/Gmail account.*Another Gmail account/);
  });

  it.each([
    ["until its account is named", {}, "Connected Gmail"],
    [
      "once its account is named",
      { account: "sam@northwind.example" },
      "Connected Gmail · sam@northwind.example",
    ],
  ])("says what connected %s", async (_, named, expected) => {
    expect(
      await card(
        [first, gmail("gmail-2", { ...connected, ...named })],
        ["gmail-2"],
        { asked: { another: true } },
      ),
    ).toMatch(new RegExp(`${expected}$`));
  });

  it.each([
    [
      { "gmail-2": "Gmail · sam@northwind.example" },
      "Gmail · sam@northwind.example was removed",
    ],
    [{}, "Gmail was removed"],
  ])(
    "says which was removed where that was kept",
    async (removed, expected) => {
      expect(await card([first], ["gmail-2"], { removed })).toMatch(
        new RegExp(`${expected}$`),
      );
    },
  );
});
