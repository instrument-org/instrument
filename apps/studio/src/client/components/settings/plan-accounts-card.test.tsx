import { renderWithProviders } from "@/tests/render";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatGPTAccountCard } from "./chatgpt-account-card";
import { ClaudeAccountCard } from "./claude-account-card";
import { GrokAccountCard } from "./grok-account-card";

const { answers, mutated } = vi.hoisted(() => ({
  answers: new Map<string, (input: unknown) => unknown>(),
  mutated: vi.fn((_route: string, _input: unknown): unknown => null),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => mutated(route, input),
      query: (route, input) => answers.get(route)?.(input),
    },
  ),
}));

const PERSONAL = "sam@finchmail.example";
const WORK = "sam@harborline.example";

const claude = (id: string, email: string, plan: string, fields = {}) => ({
  address: email,
  email,
  id,
  kind: "signed-in",
  label: email,
  plan,
  ...fields,
});
const personal = claude("claude-account", PERSONAL, "pro");
const work = claude("claude-account-a", WORK, "max");
const named = { label: "Work", name: "Work" };

/** Each card with these accounts, and those turned off. */
function show(
  card: ReactElement,
  accounts: object[],
  { off = [] }: { off?: string[] } = {},
) {
  for (const route of [
    "claudeAccount.live.status",
    "workspace.chatgptAccount.live.status",
    "workspace.grokAccount.live.status",
  ]) {
    answers.set(route, () => ({
      accounts,
      canInstall: true,
      kind: "signed-in",
      signingIn: false,
    }));
  }
  answers.set("workspace.providerConfig.live.disabled", () => off);
  renderWithProviders(card);
}

/** An account's row: its label, what is under it, and its buttons. */
async function rowOf(label: string) {
  const more = await screen.findByRole("button", { name: `More for ${label}` });
  // The words are beside the buttons' own box.
  const row = more.parentElement?.parentElement;
  if (!row) {
    throw new Error(`no row for ${label}`);
  }
  const words = [...(row.firstElementChild?.children ?? [])].map(
    (each) => each.textContent,
  );
  const buttons = within(row)
    .getAllByRole("button")
    .map((button) => button.textContent)
    // The more menu, last in every row.
    .slice(0, -1);
  return { buttons, words };
}

const usage = (
  windows: { label: string; resetsAt?: string; used: number }[],
) => ({ reading: { readAt: new Date().toISOString(), windows } });

/** Each limit an account's row has a meter for, as a screen reader says it. */
async function metersOf(label: string) {
  const more = await screen.findByRole("button", { name: `More for ${label}` });
  return within(more.parentElement ?? more)
    .queryAllByRole("meter")
    .map((meter) =>
      [
        meter.getAttribute("aria-label"),
        meter.getAttribute("aria-valuetext"),
      ].join(": "),
    );
}

/** A menu opened with the keyboard, which jsdom can do, and its items. */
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
  answers.clear();
  mutated.mockClear();
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 9, 0), toFake: ["Date"] });
  return () => {
    vi.useRealTimers();
  };
});

describe("several Claude accounts", () => {
  it("shows each by its label with its plan and what is used of it, and adds another from a button", async () => {
    answers.set("workspace.models.live.claudeUsage", (input) =>
      (input as { accountId: string }).accountId === personal.id
        ? usage([
            {
              label: "5-hour",
              resetsAt: new Date(2026, 11, 30, 10, 10).toISOString(),
              used: 100,
            },
            { label: "Weekly", used: 62 },
          ])
        : usage([
            { label: "5-hour", used: 18 },
            { label: "Weekly", used: 31 },
          ]),
    );
    show(<ClaudeAccountCard />, [personal, work]);
    await screen.findByText("18%");
    expect(await rowOf(PERSONAL)).toEqual({
      buttons: [],
      words: [PERSONAL, "Pro · Resets at 10:10 AM"],
    });
    expect(await metersOf(PERSONAL)).toEqual([
      "Session usage: 100% used. Resets at 10:10 AM",
      "Week usage: 62% used",
    ]);
    expect((await rowOf(WORK)).words).toEqual([WORK, "Max"]);
    expect(await metersOf(WORK)).toEqual([
      "Session usage: 18% used",
      "Week usage: 31% used",
    ]);
    expect(
      screen.queryByRole("button", { name: "More for Claude account" }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Add another account" }),
    );
    expect(screen.queryByRole("button", { name: "Add another account" })).toBe(
      null,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Add another account" }),
    ).toBeTruthy();
  });

  it("has no meter for a limit that isn't read, isn't reported or has reset", async () => {
    answers.set("workspace.models.live.claudeUsage", (input) => {
      switch ((input as { accountId: string }).accountId) {
        case work.id: {
          return usage([
            {
              label: "5-hour",
              resetsAt: new Date(2026, 11, 30, 8, 0).toISOString(),
              used: 100,
            },
            { label: "Weekly", used: 31 },
          ]);
        }
        case "claude-account-b": {
          return { failed: true };
        }
        default: {
          return undefined;
        }
      }
    });
    show(<ClaudeAccountCard />, [
      personal,
      work,
      claude("claude-account-b", "sam@third.example", "pro"),
    ]);
    await screen.findByText("31%");
    expect((await rowOf(WORK)).words).toEqual([WORK, "Max"]);
    expect(await metersOf(WORK)).toEqual(["Week usage: 31% used"]);
    expect(await metersOf(PERSONAL)).toEqual([]);
    expect((await rowOf("sam@third.example")).words).toEqual([
      "sam@third.example",
      "Pro",
    ]);
    expect(await metersOf("sam@third.example")).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says a limit on one model's week with the week's, and its reset where that differs", async () => {
    const resetsAt = new Date(2027, 0, 3, 11, 50).toISOString();
    answers.set("workspace.models.live.claudeUsage", () =>
      usage([
        { label: "Weekly", resetsAt, used: 62 },
        { label: "Fable weekly", resetsAt, used: 44 },
        {
          label: "Opus weekly",
          resetsAt: new Date(2027, 0, 4, 9, 0).toISOString(),
          used: 100,
        },
      ]),
    );
    show(<ClaudeAccountCard />, [personal]);
    await screen.findByText("62%");
    expect(await metersOf(PERSONAL)).toEqual([
      "Week usage: 62% used. Resets Sunday at 11:50 AM. Fable weekly: 44% used. Opus weekly: 100% used, resets Monday at 9:00 AM",
    ]);
  });

  it("puts the address first under a name, and keeps both while it is disabled", async () => {
    const read = vi.fn();
    answers.set("workspace.models.live.claudeUsage", read);
    show(<ClaudeAccountCard />, [personal, { ...work, ...named }], {
      off: [work.id],
    });
    await screen.findByRole("button", { name: "Enable" });
    expect(await rowOf("Work")).toEqual({
      buttons: ["Enable"],
      words: ["Work", `${WORK} · Max · Disabled`],
    });
    expect(await metersOf("Work")).toEqual([]);
    await waitFor(() => {
      expect(read.mock.calls).toEqual([[{ accountId: personal.id }]]);
    });
  });

  it("says which is signed out, and why one can't be used", async () => {
    show(<ClaudeAccountCard />, [
      personal,
      {
        address: WORK,
        expired: true,
        id: work.id,
        kind: "signed-out",
        label: WORK,
      },
      {
        authMethod: "api_key",
        id: "claude-account-b",
        kind: "not-a-plan",
        label: "Claude account",
      },
    ]);
    expect(await rowOf(WORK)).toEqual({
      buttons: ["Sign in again", ""],
      words: [WORK, "Signed out"],
    });
    expect((await rowOf("Claude account")).words).toEqual([
      "Claude account",
      "This sign-in uses an API key rather than a Claude subscription. Sign in with your Claude account.",
    ]);
  });
});

describe("one Claude account", () => {
  it("has its meters in its row, and offers a name", async () => {
    answers.set("workspace.models.live.claudeUsage", () =>
      usage([
        {
          label: "5-hour",
          resetsAt: new Date(2026, 11, 30, 10, 10).toISOString(),
          used: 100,
        },
      ]),
    );
    show(<ClaudeAccountCard />, [personal]);
    await screen.findByText("· Pro · Resets at 10:10 AM");
    expect(screen.getByText(PERSONAL).parentElement?.textContent).toBe(
      `${PERSONAL} · Pro · Resets at 10:10 AM`,
    );
    expect(await metersOf(PERSONAL)).toEqual([
      "Session usage: 100% used. Resets at 10:10 AM",
    ]);
    expect(await menuOf(PERSONAL)).toEqual([
      "Edit Account…",
      "Add Another Account…",
      "Disable",
      "Sign Out…",
    ]);
  });

  it("puts its name before its address", async () => {
    show(<ClaudeAccountCard />, [{ ...work, ...named }]);
    const who = await screen.findByText(`Work · ${WORK}`);
    expect(who.parentElement?.textContent).toBe(`Work · ${WORK} · Max`);
  });
});

it("marks each account's row for a link to it, and a lone one's too", async () => {
  const marked = (label: string) =>
    screen
      .getByRole("button", { name: `More for ${label}` })
      .closest('[data-setting^="provider:"]')
      ?.getAttribute("data-setting");
  show(<ClaudeAccountCard />, [personal, work]);
  await rowOf(WORK);
  expect([marked(PERSONAL), marked(WORK)]).toEqual([
    "provider:claude-account",
    "provider:claude-account-a",
  ]);
  cleanup();
  show(<ClaudeAccountCard />, [work]);
  await rowOf(WORK);
  expect(marked(WORK)).toBe("provider:claude-account-a");
});

describe("Edit account", () => {
  const field = () =>
    screen.findByRole<HTMLInputElement>("textbox", { name: "Account name" });
  const openFor = async (label: string) => {
    await menuOf(label);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit Account…" }));
    return field();
  };
  const save = () =>
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

  it("opens on the address, selected, and saves the name typed", async () => {
    show(<ClaudeAccountCard />, [personal, work]);
    const input = await openFor(WORK);
    expect(input.value).toBe(WORK);
    expect([input.selectionStart, input.selectionEnd]).toEqual([
      0,
      WORK.length,
    ]);
    expect(screen.getByText(`Claude · ${WORK}`)).toBeTruthy();
    fireEvent.change(input, { target: { value: " Work " } });
    save();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mutated.mock.calls).toEqual([
      ["claudeAccount.setName", { accountId: work.id, name: "Work" }],
    ]);
  });

  it.each([
    ["its own address typed back", WORK],
    ["nothing", " "],
  ])("takes the name away for %s", async (_what, typed) => {
    show(<ClaudeAccountCard />, [personal, { ...work, ...named }]);
    const input = await openFor("Work");
    expect(input.value).toBe("Work");
    fireEvent.change(input, { target: { value: typed } });
    save();
    await waitFor(() => {
      expect(mutated.mock.calls).toEqual([
        ["claudeAccount.setName", { accountId: work.id, name: "" }],
      ]);
    });
  });

  it("stays open and says so when the name isn't saved", async () => {
    mutated.mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    show(<ClaudeAccountCard />, [personal, work]);
    fireEvent.change(await openFor(WORK), { target: { value: "Work" } });
    save();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn’t change the account",
    );
  });

  it("asks before signing out by the address as well as the name", async () => {
    show(<ClaudeAccountCard />, [personal, { ...work, ...named }]);
    await menuOf("Work");
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign Out…" }));
    expect(
      await screen.findByRole("alertdialog", {
        name: `Sign out of Work (${WORK})?`,
      }),
    ).toBeTruthy();
  });
});

describe("ChatGPT and Grok accounts", () => {
  const account = (id: string, fields: object) => ({
    address: PERSONAL,
    email: PERSONAL,
    id,
    state: "signed-in",
    ...fields,
  });

  it("shows two ChatGPT workspaces on one address with their plans", async () => {
    show(<ChatGPTAccountCard />, [
      account("gpt-1", { label: PERSONAL, plan: "Plus" }),
      account("gpt-2", { label: `${PERSONAL} (2)`, plan: "Business" }),
      account("gpt-3", {
        label: "Finch Mail",
        name: "Finch Mail",
        plan: "Pro",
      }),
      account("gpt-4", {
        address: WORK,
        label: WORK,
        plan: "Free",
        state: "plan-disabled",
      }),
    ]);
    expect((await rowOf(PERSONAL)).words).toEqual([PERSONAL, "Plus"]);
    expect((await rowOf(`${PERSONAL} (2)`)).words).toEqual([
      `${PERSONAL} (2)`,
      "Business",
    ]);
    expect((await rowOf("Finch Mail")).words).toEqual([
      "Finch Mail",
      `${PERSONAL} · Pro`,
    ]);
    expect((await rowOf(WORK)).words).toEqual([
      WORK,
      "Free",
      "Instrument isn’t allowed to use this subscription yet",
    ]);
    expect(screen.getByRole("button", { name: "Manage usage" })).toBeTruthy();
  });

  it("leaves the plan off a lone ChatGPT account's line", async () => {
    show(<ChatGPTAccountCard />, [
      account("gpt-1", { label: PERSONAL, plan: "Plus" }),
    ]);
    expect(await screen.findByText(PERSONAL)).toBeTruthy();
  });

  it("shows each Grok account's plan, or that it has none", async () => {
    show(<GrokAccountCard />, [
      account("grok-1", { label: PERSONAL, plan: "SuperGrok" }),
      account("grok-2", {
        address: WORK,
        label: WORK,
        state: "no-subscription",
      }),
    ]);
    expect((await rowOf(PERSONAL)).words).toEqual([PERSONAL, "SuperGrok"]);
    expect(await rowOf(WORK)).toEqual({
      buttons: ["Check again"],
      words: [
        WORK,
        "This account doesn’t have a paid Grok plan. Instrument only works with paid Grok plans.",
      ],
    });
  });
});
