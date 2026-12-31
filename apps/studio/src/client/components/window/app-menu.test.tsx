import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { AppContextMenu, AppMenuButton } from "./app-menu";

/** What each mutation the menu ran was sent, by route. */
const calls = vi.hoisted(() => ({ mutated: vi.fn() }));

// Every query stays pending but the directory's marks, which list Gmail and
// a site that signs in one account at a time; a mutation records its route
// and input.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        calls.mutated(route, input);
        return null;
      },
      query: (route) =>
        route === "apps.live.catalogMarks"
          ? [
              {
                hasAccounts: true,
                name: "Gmail",
                offersAnotherAccount: true,
                slug: "gmail",
              },
              {
                hasAccounts: false,
                name: "Example Trails",
                offersAnotherAccount: false,
                slug: "example-trails",
              },
              {
                hasAccounts: true,
                name: "Example Notes",
                offersAnotherAccount: false,
                slug: "example-notes",
              },
            ]
          : undefined,
    },
  ),
}));

vi.mock("./use-connect-from-directory", () => ({
  useConnectOnPage: () => () => undefined,
}));

type App = ComponentProps<typeof AppMenuButton>["app"];

// Only what the menu reads of an app is here.
const SITE = listedApp({
  hasCredential: false,
  name: "Ycombinator",
  slug: "ycombinator",
  status: "connected",
  type: "web",
}) as unknown as App;

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

async function openMenu(
  app: App,
  props: { scope?: "account" | "all" | "page" } = {},
) {
  renderWithProviders(<AppMenuButton app={app} name={app.name} {...props} />);
  fireEvent.keyDown(screen.getByRole("button", { name: /^More for/ }), {
    key: "Enter",
  });
  await settle();
  return screen.getAllByRole("menuitem").map((item) => item.textContent ?? "");
}

describe("Rename App…", () => {
  it("asks before discarding a typed name, and not the next time it opens", async () => {
    const open = async () => {
      fireEvent.keyDown(screen.getByRole("button", { name: /^More for/ }), {
        key: "Enter",
      });
      await settle();
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename App…" }));
      await settle();
    };
    renderWithProviders(<AppMenuButton app={SITE} name={SITE.name} />);
    await open();
    fireEvent.change(screen.getByLabelText("App name"), {
      target: { value: "Hacker News" },
    });
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: /^Discard/ }));
    await settle();
    expect(screen.queryByLabelText("App name")).toBeNull();

    await open();
    expect(screen.getByLabelText("App name")).toHaveProperty(
      "value",
      SITE.name,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    await settle();
    expect(screen.queryByText("Discard changes?")).toBeNull();
    expect(screen.queryByLabelText("App name")).toBeNull();
  });

  it.each([
    { app: SITE, offered: true, what: "a site the person added" },
    {
      app: { ...SITE, name: "Gmail", service: "gmail", slug: "gmail" },
      offered: false,
      what: "an app from the directory",
    },
    {
      app: SITE,
      scope: "account",
      offered: false,
      what: "an account's row",
    },
  ] as {
    app: App;
    offered: boolean;
    scope?: "account";
    what: string;
  }[])("is offered on $what: $offered", async ({ app, offered, scope }) => {
    const items = await openMenu(app, scope ? { scope } : {});
    expect(items.includes("Rename App…")).toBe(offered);
  });

  it("sends the name typed, trimmed", async () => {
    await openMenu(SITE);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename App…" }));
    await settle();
    const field = await screen.findByRole("textbox", { name: "App name" });
    expect(screen.getByDisplayValue("Ycombinator")).toBe(field);

    fireEvent.change(field, { target: { value: "  Hacker News " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await settle();

    expect(calls.mutated).toHaveBeenCalledWith("workspace.apps.rename", {
      name: "Hacker News",
      slug: "ycombinator",
    });
  });
});

describe("a tile that stands for several accounts", () => {
  it("offers nothing that acts on one of them", async () => {
    const app = { ...SITE, name: "Gmail", service: "gmail", slug: "gmail" };
    renderWithProviders(
      <AppContextMenu
        app={app}
        name={app.name}
        onManage={() => undefined}
        opens={[]}
        scope="service"
      >
        <button type="button">Gmail</button>
      </AppContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "Gmail" }));
    await settle();
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Manage", "Connect Another Account"]);
  });
});

describe("Connect Another Account", () => {
  // Every app row in the side panel mounts a menu, so the menu finds the
  // service among the directory's marks; the whole directory, near a
  // megabyte, would be sent again each time the rows mount.
  it.each([
    { offered: true, slug: "gmail" },
    { offered: false, slug: "example-notes" },
  ])(
    "is offered for $slug as the directory's marks say: $offered",
    async ({ offered, slug }) => {
      const items = await openMenu(
        { ...SITE, name: slug, service: slug, slug },
        { scope: "all" },
      );
      expect(items.includes("Connect Another Account")).toBe(offered);
    },
  );
});

describe("Edit Account…", () => {
  const server = listedApp({
    authKind: "none",
    hasCredential: false,
    name: "Example Trails",
    service: "example-trails",
    slug: "example-trails",
    status: "connected",
    type: "mcp",
  });
  const unlisted = { ...server, service: undefined, slug: "own-server" };
  it.each([
    { app: server, offered: false, what: "a service with no accounts" },
    {
      app: { ...server, authKind: undefined, type: "web" },
      offered: true,
      what: "one worked on its site all the same",
    },
    {
      app: { ...server, service: "example-notes", slug: "example-notes" },
      offered: true,
      what: "a service with accounts",
    },
    {
      app: unlisted,
      offered: false,
      what: "an unlisted server that takes no sign-in",
    },
    {
      app: { ...unlisted, authKind: "env", type: "mcp-local" },
      offered: true,
      what: "an unlisted server that takes a key",
    },
    {
      app: { ...unlisted, authKind: undefined, type: "cli" },
      offered: false,
      what: "an unlisted command",
    },
  ])("is offered on $what: $offered", async ({ app, offered }) => {
    const items = await openMenu(app as unknown as App, { scope: "account" });
    expect(items.includes("Edit Account…")).toBe(offered);
  });
});

describe("Remove…", () => {
  const oauth = listedApp({
    authKind: "oauth",
    hasCredential: false,
    name: "Asana",
    slug: "asana",
    status: "connected",
    type: "mcp",
  });
  const key = listedApp({
    authKind: "bearer",
    hasCredential: true,
    keys: [{ isSaved: true }],
    name: "Asana",
    slug: "asana.api",
    status: "failed",
    type: "api",
  });
  it.each([
    [
      oauth,
      "The saved sign-in will be deleted. You can add Asana again any time.",
    ],
    [key, "The saved key will be deleted. You’ll need it to add Asana again."],
    [
      { ...oauth, ways: [key] },
      "The saved sign-in and key will be deleted. You’ll need the key to add Asana again.",
    ],
    [
      { ...key, ways: [{ ...key, slug: "asana.other" }] },
      "The saved keys will be deleted. You’ll need them to add Asana again.",
    ],
    [
      { ...oauth, connectedHere: false, status: "needs-sign-in" },
      "You can add Asana again any time.",
    ],
  ])("says what goes with the app: %#", async (app, line) => {
    await openMenu(app as unknown as App);
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove…" }));
    await settle();
    expect(screen.getByText(line)).toBeTruthy();
  });
});
