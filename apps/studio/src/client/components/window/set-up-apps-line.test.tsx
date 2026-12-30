import { ActiveTabProvider } from "@/client/hooks/use-active-tab";
import { clearKeptState, readKept, writeKept } from "@/client/lib/kept-state";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { SetUpAppsLine } from "./set-up-apps-line";

const served = vi.hoisted(() => ({
  opened: [] as string[],
}));
vi.mock("@/client/rpc/client", async () => {
  const query = (key: string, read: () => unknown) => ({
    queryOptions: () => ({ queryFn: read, queryKey: [key] }),
  });
  const live = (key: string, read: () => unknown) => ({
    experimental_liveOptions: () => ({ queryFn: read, queryKey: [key] }),
  });
  const slugs = ["slack", "notion", "linear", "figma", "zoom"];
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      apps: {
        fromBrowser: query("fromBrowser", () => []),
        live: {
          catalogMarks: live("marks", () =>
            slugs.map((slug) => ({ domain: `${slug}.com`, name: slug, slug })),
          ),
        },
        onThisMac: query("onThisMac", () => slugs.map((slug) => ({ slug }))),
        openedOnThisMac: query("openedOnThisMac", () => served.opened),
        readyToSetUpClosed: query("readyToSetUpClosed", () => []),
      },
      workspace: {
        apps: {
          live: {
            list: live("list", () => ({ apps: [], invalid: [], toSetUp: [] })),
          },
        },
      },
    }),
  };
});
vi.mock("@/client/hooks/use-connected-plans", () => ({
  useConnectedPlans: () => undefined,
}));

/** New tabs side by side in the DOM, the last of them on screen. */
function Tabs({ count }: { count: number }) {
  return Array.from({ length: count }, (_, at) => (
    <ActiveTabProvider isActive={at === count - 1} key={at}>
      <div data-testid={`tab-${at}`}>
        <SetUpAppsLine onOpen={() => undefined} tabId={`tab-${at}`} />
      </div>
    </ActiveTabProvider>
  ));
}

const tab = (at: number) => screen.getByTestId(`tab-${at}`);

beforeEach(() => {
  clearKeptState();
  served.opened = ["slack", "notion", "linear", "figma"];
});

it("names two apps opened lately in each tab, and hides in every tab once closed", async () => {
  const { rerender } = renderWithProviders(<Tabs count={1} />);
  await waitFor(() => {
    expect(tab(0).textContent).toBe("Set up slack and notion");
  });

  rerender(<Tabs count={2} />);
  await waitFor(() => {
    expect(tab(1).textContent).toBe("Set up linear and figma");
  });
  expect(tab(0).textContent).toBe("Set up slack and notion");

  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[1]!);
  expect(tab(0).textContent).toBe("");
  expect(tab(1).textContent).toBe("");
  rerender(<Tabs count={3} />);
  expect(tab(2).textContent).toBe("");
});

it("stays hidden for a person who closed it in an earlier build", async () => {
  writeKept("view", "new-tab-set-up-closed.v1", ["slack"]);
  renderWithProviders(<Tabs count={1} />);
  await waitFor(() => {
    expect(readKept("view", "new-tab-set-up-turns.v1")).toMatchObject({
      closes: 1,
    });
  });
  expect(readKept("view", "new-tab-set-up-closed.v1")).toBeUndefined();
  expect(tab(0).textContent).toBe("");
});

it("gives no turn to a tab that has not been on screen", async () => {
  renderWithProviders(<Tabs count={2} />);
  await waitFor(() => {
    expect(tab(1).textContent).toBe("Set up slack and notion");
  });
  expect(tab(0).textContent).toBe("");
});
