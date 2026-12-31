// The ChatGPT, Claude and Grok rows share one layout: one account reads like
// any row, several each get a row under the name.
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { page, userEvent } from "vitest/browser";

import { installFocusRing } from "../../lib/focus-ring";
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
  "workspace.providerConfig.live.disabled": [],
  "providerConfig.metadata.list": [],
};

/** A reading of a Claude account's usage, as its route gives it. */
const usage = (
  windows: { label: string; resetsAt?: string; used: number }[],
) => ({ reading: { readAt: new Date().toISOString(), windows } });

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

// The middle of an afternoon, so a limit that resets in an hour resets the same
// day: "tomorrow" makes the line longer.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 3, 15, 0));
});

afterEach(() => {
  vi.useRealTimers();
  calls.length = 0;
  installWindowStubs();
});

describe("plan account cards", () => {
  it("gives each of several Claude accounts its own row and actions", async () => {
    const screen = await renderInBrowser(
      <div className="w-[640px]">
        <ClaudeAccountCard />
      </div>,
    );
    await expect.element(screen.getByText("sam@example.com")).toBeVisible();
    await expect.element(screen.getByText("Max")).toBeVisible();
    await expect.element(screen.getByText("sam@work.example")).toBeVisible();
    await expect.element(screen.getByText("Team")).toBeVisible();
    await expect.element(screen.getByText("sam@old.example")).toBeVisible();
    await expect.element(screen.getByText("Signed out")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Sign in again" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Add another account" }))
      .toBeVisible();
  });

  it.each([320, 640])(
    "keeps every row in place when usage arrives, with room for it, at %ipx",
    async (width) => {
      let answerUsage: ((usage: object) => void) | undefined;
      ANSWERS["workspace.models.live.claudeUsage"] = new Promise((resolve) => {
        answerUsage = resolve;
      });
      const screen = await renderInBrowser(
        <div data-testid="card" style={{ width }}>
          <ClaudeAccountCard />
        </div>,
      );
      const button = screen.getByRole("button", {
        name: "Add another account",
      });
      await expect.element(button).toBeVisible();
      const before = button.element().getBoundingClientRect().top;
      answerUsage?.(
        usage([
          {
            label: "5-hour",
            resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
            used: 100,
          },
          { label: "Weekly", used: 62 },
        ]),
      );
      const meters = screen.getByRole("meter");
      await expect.element(meters).toHaveLength(4);
      expect(button.element().getBoundingClientRect().top).toBe(before);
      const card = screen.getByTestId("card").element();
      const { right } = card.getBoundingClientRect();
      for (const meter of meters.elements()) {
        expect(meter.getBoundingClientRect().right).toBeLessThan(right);
      }
      const words = screen.getByText("sam@work.example").element();
      expect(words.scrollWidth).toBe(words.clientWidth);
      delete ANSWERS["workspace.models.live.claudeUsage"];
    },
  );

  it.each([
    [1, 400],
    [2, 400],
    [2, 640],
  ])(
    "keeps the menu at the right edge with %i accounts at %ipx",
    async (count, width) => {
      const status = ANSWERS["claudeAccount.live.status"];
      onTestFinished(() => {
        ANSWERS["claudeAccount.live.status"] = status;
        delete ANSWERS["workspace.models.live.claudeUsage"];
      });
      ANSWERS["claudeAccount.live.status"] = {
        ...(status as object),
        accounts: ["sam@finchmail.example", "sam@work.example"]
          .slice(0, count)
          .map((email, index) =>
            claudeAccount(`claude-account-${index}`, email),
          ),
      };
      ANSWERS["workspace.models.live.claudeUsage"] = usage([
        { label: "5-hour", used: 18 },
      ]);
      const screen = await renderInBrowser(
        <div data-testid="card" style={{ width }}>
          <ClaudeAccountCard />
        </div>,
      );
      await expect.element(screen.getByRole("meter").first()).toBeVisible();
      const card = screen.getByTestId("card").element();
      const menu = screen.getByRole("button", { name: /^More for/ }).first();
      const { right } = card.getBoundingClientRect();
      expect(right - menu.element().getBoundingClientRect().right).toBeLessThan(
        24,
      );
    },
  );

  it("shortens a named account's address before when its limit resets", async () => {
    const accounts = ANSWERS["claudeAccount.live.status"];
    onTestFinished(() => {
      ANSWERS["claudeAccount.live.status"] = accounts;
      delete ANSWERS["workspace.models.live.claudeUsage"];
    });
    const [first, second] = ["sam@example.com", "sam@work.example"].map(
      (email, index) => ({
        ...claudeAccount(`claude-account-${index}`, email),
        address: `a.much.longer.address.than.most.${email}`,
        label: `Name ${index}`,
        name: `Name ${index}`,
      }),
    );
    ANSWERS["claudeAccount.live.status"] = {
      ...(accounts as object),
      accounts: [first, second],
    };
    ANSWERS["workspace.models.live.claudeUsage"] = usage([
      {
        label: "5-hour",
        resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
        used: 100,
      },
    ]);
    const screen = await renderInBrowser(
      <div className="w-[480px]">
        <ClaudeAccountCard />
      </div>,
    );
    const facts = screen.getByText(/Resets at/).first();
    await expect.element(facts).toBeVisible();
    expect(facts.element().scrollWidth).toBe(facts.element().clientWidth);
    const address = facts.element().previousElementSibling;
    expect(address?.scrollWidth).toBeGreaterThan(address?.clientWidth ?? 0);
  });

  it.each([480, 560, 640])(
    "keeps when a lone account's limit resets whole, and who it is readable, at %ipx",
    async (width) => {
      const accounts = ANSWERS["claudeAccount.live.status"];
      onTestFinished(() => {
        ANSWERS["claudeAccount.live.status"] = accounts;
        delete ANSWERS["workspace.models.live.claudeUsage"];
      });
      ANSWERS["claudeAccount.live.status"] = {
        ...(accounts as object),
        accounts: [claudeAccount("claude-account", "sam@finchmail.example")],
      };
      ANSWERS["workspace.models.live.claudeUsage"] = usage([
        {
          label: "5-hour",
          resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
          used: 100,
        },
      ]);
      const screen = await renderInBrowser(
        <div style={{ width }}>
          <ClaudeAccountCard />
        </div>,
      );
      const facts = screen.getByText(/Resets /);
      await expect.element(facts).toBeVisible();
      expect(facts.element().scrollWidth).toBe(facts.element().clientWidth);
      const who = screen.getByText("sam@finchmail.example").element();
      expect(who.clientWidth).toBeGreaterThan(90);
    },
  );

  it("says when a limit resets to a person on the keyboard", async () => {
    const uninstall = installFocusRing();
    ANSWERS["workspace.models.live.claudeUsage"] = usage([
      {
        label: "5-hour",
        resetsAt: new Date(Date.now() + 60_000).toISOString(),
        used: 18,
      },
    ]);
    const screen = await renderInBrowser(
      <div className="w-[640px]">
        <ClaudeAccountCard />
      </div>,
    );
    await expect.element(screen.getByRole("meter").first()).toBeVisible();
    // The first Tab only brings the keyboard into the test's frame.
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab({ shift: true });
    await expect.element(screen.getByRole("meter").first()).toHaveFocus();
    await expect
      .element(page.getByRole("tooltip"))
      .toMatchTextContent(/^Resets /);
    uninstall();
    delete ANSWERS["workspace.models.live.claudeUsage"];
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

  it("gives ChatGPT's several accounts a row each and leaves Grok's single one its line", async () => {
    const screen = await renderInBrowser(
      <div className="flex w-[640px] flex-col gap-4">
        <ChatGPTAccountCard />
        <GrokAccountCard />
      </div>,
    );
    await expect.element(screen.getByText("sam@work.example")).toBeVisible();
    await expect.element(screen.getByText("Signed out")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Manage usage" }))
      .toBeVisible();
    await expect
      .element(screen.getByText("sam@x.example · SuperGrok"))
      .toBeVisible();
  });

  it.each([320, 640])(
    "ends a lone account's line with a link that adds another, at %ipx",
    async (width) => {
      const screen = await renderInBrowser(
        <div style={{ width }}>
          <GrokAccountCard />
        </div>,
      );
      const line = screen.getByText("sam@x.example · SuperGrok");
      await expect.element(line).toBeVisible();
      const link = screen.getByRole("button", { name: "Add another account" });
      const words = line.element().getBoundingClientRect();
      const box = link.element().getBoundingClientRect();
      if (width === 640) {
        expect(box.top).toBeLessThan(words.bottom);
        expect(box.left).toBeGreaterThan(words.right);
      } else {
        expect(box.top).toBeGreaterThanOrEqual(words.bottom - 1);
        expect(box.left).toBe(words.left);
      }
      await userEvent.click(link);
      expect(calls.map((call) => call.path)).toContain(
        "workspace.grokAccount.signIn",
      );
      // A sign-in waits for the whole window, the next test's too.
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    },
  );
});
