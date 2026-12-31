import { PermissionsSection } from "@/client/components/settings/permissions-section";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

type View = RPCOutput["workspace"]["permissions"]["get"];

const host = vi.hoisted(() => ({ view: undefined as unknown }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.permissions.get"
          ? host.view
          : route === "workspace.permissions.events.changed"
            ? { revision: 0 }
            : undefined,
    },
  ),
}));

const NOTHING_ALLOWED: View = {
  alwaysOpen: { caches: [], chats: "", programs: [], workFolders: "" },
  apps: [],
  dangerouslyAllowEveryFolder: false,
  folders: [],
  home: "/Users/sam",
  location: "ask",
  places: [],
  untouched: true,
};

it("lists a folder allowed on a chat's card on a Permissions page already open", async () => {
  host.view = NOTHING_ALLOWED;
  const { queryClient } = renderWithProviders(<PermissionsSection />);
  await screen.findByText("Folders");
  const folder = { name: "Access for Recipes" };
  expect(screen.queryByRole("combobox", folder)).toBeNull();

  host.view = {
    ...NOTHING_ALLOWED,
    folders: [
      { addedAt: new Date(0), level: "allow", path: "/Volumes/Recipes" },
    ],
  } satisfies View;
  // The host says a change, which the stream opened again stands in for.
  await act(() =>
    queryClient.refetchQueries({
      queryKey:
        rpcClient.workspace.permissions.events.changed.experimental_liveKey(),
    }),
  );

  expect(await screen.findByRole("combobox", folder)).toBeDefined();
});
