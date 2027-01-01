import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { MacAppPermissions } from "./mac-app-permissions";

const served = vi.hoisted(() => ({
  mutations: [] as [string, unknown][],
  permissions: [] as object[],
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        served.mutations.push([route, input]);
        return {};
      },
      query: (route) =>
        route === "workspace.apps.live.permissions" ? served.permissions : null,
    },
  ),
}));

const read = {
  allows: "Read messages",
  id: "read",
  macosName: "Messages",
  needs: "folder",
  status: "allowed",
};
const send = {
  allows: "Send messages",
  id: "send",
  macosName: "Messages",
  needs: "control",
  status: "allowed",
};

function show(...permissions: object[]) {
  served.permissions = permissions;
  renderWithProviders(<MacAppPermissions slug="apple-messages" />);
  return screen.findByRole("region", { name: "Permissions" });
}

beforeEach(() => {
  served.mutations = [];
});

it("asks for one nobody has answered from its own row", async () => {
  await show(read, { ...send, status: "not-asked" });

  fireEvent.click(screen.getByRole("button", { name: "Allow: Send messages" }));
  await waitFor(() => {
    expect(served.mutations).toEqual([
      ["workspace.apps.askPermission", { id: "send", slug: "apple-messages" }],
    ]);
  });
});

it.each([
  ["control", "Automation"],
  ["data", "Media"],
])(
  "opens the pane macOS lists Music's refused %s under",
  async (needs, pane) => {
    await show({ ...send, macosName: "Music", needs, status: "denied" });

    fireEvent.click(
      screen.getByRole("button", { name: /^Open System Settings/ }),
    );
    await waitFor(() => {
      expect(served.mutations).toEqual([
        ["features.openPrivacySettings", { pane }],
      ]);
    });
  },
);

it("offers no second question while the Mac asks one", async () => {
  await show(
    { ...send, status: "asking" },
    { ...read, id: "attachments", status: "not-asked" },
  );

  const allow = screen.getByRole("button", { name: /^Allow/ });
  expect(allow.hasAttribute("disabled")).toBe(true);
});

it("offers to look again at one that couldn't be checked", async () => {
  await show({ ...read, needs: "data", status: "unknown" });

  fireEvent.click(screen.getByRole("button", { name: /^Try again/ }));
  await waitFor(() => {
    expect(served.mutations).toHaveLength(1);
  });
});

describe("with everything allowed", () => {
  it("shows nothing", async () => {
    served.permissions = [read, send];
    const { queryClient } = renderWithProviders(
      <MacAppPermissions slug="apple-messages" />,
    );
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0);
      expect(queryClient.getQueryCache().getAll()).not.toEqual([]);
    });
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows the last one allowed before the rows go", async () => {
    served.permissions = [read, { ...send, status: "asking" }];
    const { queryClient } = renderWithProviders(
      <MacAppPermissions slug="apple-messages" />,
    );
    const card = await screen.findByRole("region", { name: "Permissions" });
    // Only the timeout: an animation that starts on a fake clock and goes on by
    // the real one may never end.
    vi.useFakeTimers({ toFake: ["clearTimeout", "setTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const [query] = queryClient.getQueryCache().getAll();
    act(() => {
      queryClient.setQueryData(query?.queryKey ?? [], [read, send]);
    });
    await act(() => vi.advanceTimersByTimeAsync(20));
    expect(card.textContent).toBe("Read messagesAllowedSend messagesAllowed");

    await act(() => vi.advanceTimersByTimeAsync(1000));
    // Then they close, over an animation's own frames.
    vi.useRealTimers();
    await waitFor(() => {
      expect(screen.queryByRole("region")).toBeNull();
    });
  });
});
