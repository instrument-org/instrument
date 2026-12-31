// The ChatGPT, Claude and Grok rows share one layout: one account reads like
// any row, several each get a line under the name.
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { renderInBrowser } from "../../../tests/render-browser";
import { installWindowStubs } from "../../../tests/window-stubs";
import { ChatGPTAccountCard } from "./chatgpt-account-card";
import { ClaudeAccountCard } from "./claude-account-card";
import { GrokAccountCard } from "./grok-account-card";
import { SettingsAskContext } from "./settings-ask";

const claudeAccount = (id: string, email: string, plan = "Max") => ({
  email,
  id,
  kind: "signed-in",
  label: email,
  plan,
});

/** The accounts turned off, by id. */
const disabled: string[] = [];

/** What each query answers, by its path under `rpcClient`. */
const ANSWERS: Record<string, unknown> = {
  "workspace.chatgptAccount.live.status": {
    accounts: [
      { id: "gpt-1", label: "sam@example.com", state: "signed-in" },
      { id: "gpt-2", label: "sam@work.example", state: "signed-out" },
    ],
  },
  "claudeAccount.live.status": {
    accounts: [
      claudeAccount("claude-account", "sam@example.com"),
      claudeAccount("claude-account-a", "sam@work.example", "Team"),
      {
        expired: true,
        id: "claude-account-b",
        kind: "signed-out",
        label: "sam@old.example",
      },
    ],
    canInstall: true,
    executablePath: "/claude",
    finishing: false,
    kind: "signed-in",
    signingIn: false,
  },
  "workspace.grokAccount.live.status": {
    accounts: [
      {
        id: "grok-1",
        label: "sam@x.example",
        plan: "SuperGrok",
        state: "signed-in",
      },
    ],
  },
  "workspace.providerConfig.live.disabled": disabled,
  "providerConfig.metadata.list": [],
};

/** Each call made, by its path, with its input. */
const calls: { input: unknown; path: string }[] = [];

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (path, input) => {
        calls.push({ input, path });
        return undefined;
      },
      mutate: () => null,
      query: (path) => ANSWERS[path] ?? null,
    },
  ),
}));

afterEach(() => {
  disabled.length = 0;
  calls.length = 0;
  installWindowStubs();
});

describe("plan account cards", () => {
  it("gives each of several Claude accounts its own line and actions", async () => {
    const screen = await renderInBrowser(
      <div className="w-[640px]">
        <ClaudeAccountCard />
      </div>,
    );
    await expect
      .element(screen.getByText("sam@example.com · Max"))
      .toBeVisible();
    await expect
      .element(screen.getByText("sam@work.example · Team"))
      .toBeVisible();
    await expect
      .element(screen.getByText("sam@old.example · Signed out"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Usage" }))
      .toHaveLength(2);
    await expect
      .element(screen.getByRole("button", { name: "Sign in again" }))
      .toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "More for Claude account" }),
    );
    await expect
      .element(page.getByRole("menuitem", { name: "Add Another Account" }))
      .toBeVisible();
  });

  it("keeps a disabled account's address and plan beside another account", async () => {
    disabled.push("claude-account");
    const screen = await renderInBrowser(
      <div className="w-[640px]">
        <ClaudeAccountCard />
      </div>,
    );
    await expect
      .element(screen.getByText("sam@example.com · Max · Disabled"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Enable" }))
      .toBeVisible();
  });

  it("signs an account in again from a copied link", async () => {
    const screen = await renderInBrowser(
      <div className="w-[640px]">
        <ClaudeAccountCard />
      </div>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Other ways to sign in" }),
    );
    await userEvent.click(
      page.getByRole("menuitem", { name: "Copy Sign-in Link" }),
    );
    await expect
      .element(
        screen.getByText("Link copied. Open it in any browser to sign in."),
      )
      .toBeVisible();
    expect(
      calls.find((call) => call.path === "claudeAccount.signIn")?.input,
    ).toEqual({
      accountId: "claude-account-b",
      another: undefined,
      opensIn: "link",
    });
  });

  it("opens the usage of the account it was asked for, over another's", async () => {
    const card = (usage: string, n: number) => (
      <SettingsAskContext.Provider value={{ n, usage }}>
        <ClaudeAccountCard />
      </SettingsAskContext.Provider>
    );
    const isOpen = (screen: Awaited<ReturnType<typeof renderInBrowser>>) =>
      screen
        .getByRole("button", { name: "Usage" })
        .elements()
        .map((button) => button.getAttribute("aria-expanded"));
    const screen = await renderInBrowser(card("claude-account-a", 1));
    await expect.poll(() => isOpen(screen)).toEqual(["false", "true"]);
    await screen.rerender(card("claude-account", 2));
    await expect.poll(() => isOpen(screen)).toEqual(["true", "false"]);
  });

  it("keeps ChatGPT's several accounts and Grok's single one as they were", async () => {
    const screen = await renderInBrowser(
      <div className="flex w-[640px] flex-col gap-4">
        <ChatGPTAccountCard />
        <GrokAccountCard />
      </div>,
    );
    await expect
      .element(screen.getByText("sam@work.example · Signed out"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Manage usage" }))
      .toBeVisible();
    await expect
      .element(screen.getByText("sam@x.example · SuperGrok"))
      .toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "More for sam@x.example" }),
    );
    await expect
      .element(page.getByRole("menuitem", { name: "Add Another Account" }))
      .toBeVisible();
  });
});
