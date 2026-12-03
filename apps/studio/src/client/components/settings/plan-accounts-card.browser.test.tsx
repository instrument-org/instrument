// The ChatGPT, Claude and Grok cards share one layout: one account reads like
// any card, several each get a line under the name.
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { renderInBrowser } from "../../../tests/render-browser";
import { installWindowStubs } from "../../../tests/window-stubs";
import { ChatGPTAccountCard } from "./chatgpt-account-card";
import { ClaudeAccountCard } from "./claude-account-card";
import { GrokAccountCard } from "./grok-account-card";

const claudeAccount = (id: string, email: string, plan = "Max") => ({
  email,
  id,
  kind: "signed-in",
  label: email,
  plan,
});

/** What each query answers, by its path under `rpcClient`. */
const ANSWERS: Record<string, unknown> = {
  "chatgptAccount.live.status": {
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
  "grokAccount.live.status": {
    accounts: [
      {
        id: "grok-1",
        label: "sam@x.example",
        plan: "SuperGrok",
        state: "signed-in",
      },
    ],
  },
  "providerConfig.live.disabled": [],
  "providerConfig.metadata.list": [],
};

/** Each call made, by its path, with its input. */
const calls: { input: unknown; path: string }[] = [];

/** Any `rpcClient` path, answering queries from `ANSWERS` and recording calls. */
function rpcPath(path: string[]): unknown {
  const options = () => ({
    queryFn: () => ANSWERS[path.join(".")] ?? null,
    queryKey: path,
  });
  const end: Record<string, unknown> = {
    call: (input: unknown) => {
      calls.push({ input, path: path.join(".") });
      return new Promise(() => {});
    },
    experimental_liveOptions: options,
    mutationOptions: () => ({ mutationFn: () => Promise.resolve() }),
    queryOptions: options,
  };
  return new Proxy(end, {
    get: (target, key) =>
      typeof key === "string" && key in target
        ? target[key]
        : rpcPath([...path, String(key)]),
  });
}

vi.mock("@/client/rpc/client", () => ({ rpcClient: rpcPath([]) }));

afterEach(() => {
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
      .element(page.getByRole("menuitem", { name: "Add another account" }))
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
      page.getByRole("menuitem", { name: "Copy sign-in link" }),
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
      .element(page.getByRole("menuitem", { name: "Add another account" }))
      .toBeVisible();
  });
});
