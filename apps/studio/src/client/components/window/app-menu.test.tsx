import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { AppMenuButton } from "./app-menu";

/** What each mutation the menu ran was sent, by route. */
const calls = vi.hoisted(() => ({ mutated: vi.fn() }));

// Every query stays pending but the directory's marks, which list Gmail; a
// mutation records its route and input.
vi.mock("@/client/rpc/client", () => {
  const pending = () => new Promise(() => undefined);
  const procedure = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      apply: () => pending(),
      get(_target, key) {
        if (key === "queryOptions" || key === "experimental_liveOptions") {
          return () => ({
            queryFn:
              path.join(".") === "apps.live.catalogMarks"
                ? () => Promise.resolve([{ name: "Gmail", slug: "gmail" }])
                : pending,
            queryKey: path,
          });
        }
        if (key === "mutationOptions") {
          return (options: object) => ({
            mutationFn: (input: unknown) => {
              calls.mutated(path.join("."), input);
              return Promise.resolve();
            },
            ...options,
          });
        }
        return typeof key === "string" ? procedure([...path, key]) : undefined;
      },
    });
  return { rpcClient: procedure([]) };
});

vi.mock("./use-connect-from-directory", () => ({
  useConnectOnPage: () => () => undefined,
}));

type App = ComponentProps<typeof AppMenuButton>["app"];

// Only what the menu reads of an app is here.
const SITE = {
  hasCredential: false,
  name: "Ycombinator",
  slug: "ycombinator",
  status: "connected",
  type: "web",
} as App;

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

    expect(calls.mutated).toHaveBeenCalledWith("apps.rename", {
      name: "Hacker News",
      slug: "ycombinator",
    });
  });
});

describe("Connect Another Account", () => {
  // Every app row in the side panel mounts a menu, so the menu finds the
  // service among the directory's marks; the whole directory, near a
  // megabyte, would be sent again each time the rows mount.
  it("is offered for a service the directory's marks list", async () => {
    const items = await openMenu(
      { ...SITE, name: "Gmail", service: "gmail", slug: "gmail" },
      { scope: "all" },
    );
    expect(items).toContain("Connect Another Account");
  });
});
