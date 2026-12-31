import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { accounts, mutated } = vi.hoisted(() => ({
  accounts: { claude: [] as object[] },
  mutated: vi.fn(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        mutated(route, input);
        return null;
      },
      query: (route) =>
        route === "claudeAccount.live.status"
          ? { accounts: accounts.claude, canInstall: true, kind: "signed-in" }
          : undefined,
    },
  ),
}));
vi.mock("./context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./context")>()),
  useWindow: () => ({ browser: null, openPage: vi.fn() }),
}));
vi.mock("./plan-sign-in", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./plan-sign-in")>()),
  usePendingGrokCode: () => undefined,
  usePlanSignIns: () => ({
    claude: { cancel: vi.fn(), phase: "idle", start: vi.fn() },
    noteShown: () => undefined,
  }),
}));

import { AiAppAccounts } from "./ai-app-accounts";

const account = (id: string, address: string, plan: string, fields = {}) => ({
  address,
  id,
  kind: "signed-in",
  label: address,
  plan,
  ...fields,
});

function show(...held: object[]) {
  accounts.claude = held;
  renderWithProviders(
    <AiAppAccounts
      app={undefined}
      entrySlug="claude"
      name="Claude"
      provider="claude"
      slug="claude"
    />,
  );
}

/** Opens the menu of the account called `label`, and what it offers. */
async function menuOf(label: string) {
  fireEvent.keyDown(
    await screen.findByRole("button", { name: `More for ${label}` }),
    { key: "Enter" },
  );
  return (await screen.findAllByRole("menuitem")).map(
    (item) => item.textContent,
  );
}

beforeEach(() => {
  mutated.mockClear();
});

it("leads each of several accounts with its label, and signs out of the one asked about", async () => {
  show(
    account("claude-account", "sam@finchmail.example", "pro"),
    account("claude-account-a", "sam@harborline.example", "max", {
      label: "Work",
      name: "Work",
    }),
  );
  expect(await screen.findByText("sam@finchmail.example")).toBeTruthy();
  expect(screen.getByText("Claude subscription · Pro")).toBeTruthy();
  expect(screen.getByText("Work")).toBeTruthy();
  expect(
    screen.getByText("sam@harborline.example · Claude subscription · Max"),
  ).toBeTruthy();

  expect(await menuOf("Work")).toEqual(["Sign Out…"]);
  fireEvent.click(screen.getByRole("menuitem"));
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  await vi.waitFor(() => {
    expect(mutated.mock.calls).toEqual([
      ["claudeAccount.signOut", { accountId: "claude-account-a" }],
    ]);
  });
});

it("leads a lone account with the subscription, as it had", async () => {
  show(account("claude-account", "sam@finchmail.example", "pro"));
  expect(await screen.findByText("Claude subscription")).toBeTruthy();
  expect(screen.getByText("sam@finchmail.example · Pro")).toBeTruthy();
  expect(await menuOf("sam@finchmail.example")).toEqual(["Disconnect"]);
});
