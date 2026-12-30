import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import { toast } from "@/client/lib/toast";
import { useSetAtom } from "jotai";
import { useEffect } from "react";
import { expect, it, vi } from "vitest";

import { signInsWaitingAtom, useSignInLanding } from "./use-sign-in-landing";

const served = vi.hoisted(() => ({ apps: [] as object[] }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.apps.live.list"
          ? { apps: served.apps.map(listedApp), commandLines: [] }
          : [],
    },
  ),
}));

/** A window whose sign-in for an app was started outside a chat. */
function Window({
  openScreen,
  slug,
}: {
  openScreen: (href: string) => void;
  slug: string;
}) {
  const setWaiting = useSetAtom(signInsWaitingAtom);
  useEffect(() => {
    setWaiting(
      new Map([[slug, { from: 1, inChat: false, where: "external" }]]),
    );
  }, [setWaiting, slug]);
  useSignInLanding(openScreen);
  return null;
}

const asana = { name: "Asana", slug: "asana", status: "connected" };

it.each([
  { label: "Edit account", others: ["asana-2"], what: "beside another" },
  { label: undefined, others: [], what: "by itself" },
])("offers to edit an account connected $what", async ({ label, others }) => {
  const said = vi.spyOn(toast, "success");
  said.mockClear();
  served.apps = ["asana", ...others].map((slug) => ({
    ...asana,
    account: `${slug}@example.com`,
    service: "asana",
    slug,
    type: "mcp",
  }));
  renderWithProviders(<Window openScreen={vi.fn()} slug="asana" />);
  await vi.waitFor(() => {
    expect(said).toHaveBeenCalled();
  });
  expect(said.mock.calls[0]?.[1]?.action).toEqual(
    label === undefined ? undefined : expect.objectContaining({ label }),
  );
});

it("asks for a name for an account that has none, beside the ones it is told apart from", async () => {
  const said = vi.spyOn(toast, "success");
  said.mockClear();
  const account = { ...asana, service: "asana", type: "mcp" };
  served.apps = [
    { ...account, account: "Harbor Desk" },
    { ...account, slug: "asana-2" },
  ];
  renderWithProviders(<Window openScreen={vi.fn()} slug="asana-2" />);
  await vi.waitFor(() => {
    expect(said).toHaveBeenCalledWith(
      "Connected Asana",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Add name" }),
        description: "Name this account to tell it apart from Harbor Desk.",
      }),
    );
  });
});

it.each([
  [
    "an app",
    { ...asana, type: "mcp" },
    "asana",
    "You can use it in your chats.",
  ],
  [
    "a direct connection added beside its site",
    {
      ...asana,
      type: "web",
      ways: [listedApp({ ...asana, slug: "asana.tools", type: "mcp" })],
    },
    "asana.tools",
    "Instrument can work in it without opening a tab.",
  ],
])("lands %s on the app's page", async (_, app, slug, description) => {
  const said = vi.spyOn(toast, "success");
  served.apps = [app];
  const openScreen = vi.fn();
  renderWithProviders(<Window openScreen={openScreen} slug={slug} />);
  await vi.waitFor(() => {
    expect(openScreen).toHaveBeenCalledWith("/apps/asana", expect.anything());
  });
  expect(said).toHaveBeenCalledWith(
    "Connected Asana",
    expect.objectContaining({ description }),
  );
});
