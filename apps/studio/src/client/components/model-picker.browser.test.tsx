import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { noticeFor, readModelStatus } from "@/client/lib/model-status";
import { pageRequestAtom } from "@/client/atoms/page-requests";
import { ariaSnapshot } from "@/tests/aria-snapshot";
import { renderInBrowser } from "@/tests/render-browser";
import {
  AIGatewayModel,
  AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema, OUR_MODELS } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { getDefaultStore } from "jotai";
import { useState } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ModelPicker } from "./model-picker";

type Status = RPCOutput["billing"]["status"];

/** The account's billing status, as the picker reads it; a Basic plan unless a test says otherwise. */
const account = vi.hoisted(() => ({
  status: undefined as unknown,
}));
vi.mock("@/client/hooks/use-billing-status", () => ({
  useBillingStatus: () => ({ data: account.status, isSignedIn: true }),
}));

/** What a Claude account's usage read returns, for every account. */
const claudeUsage = vi.hoisted(() => ({
  /** Held open, the read stays out until it settles. */
  read: undefined as Promise<void> | undefined,
  windows: [] as { label: string; resetsAt?: string; used: number }[],
}));
/** The Claude accounts' status, and a sign-in that waits until it is canceled. */
const claudeSignIn = vi.hoisted(() => ({
  accounts: [] as {
    email?: string;
    id: string;
    kind: "signed-in";
    label: string;
    plan: string;
  }[],
  cancel: vi.fn(() => Promise.resolve()),
  start: vi.fn(() => new Promise(() => {})),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {
      claudeAccount: {
        cancelSignIn: { call: claudeSignIn.cancel },
        signIn: { call: claudeSignIn.start },
      },
    },
    {
      query: async (route) => {
        if (route === "workspace.providerConfig.credits") {
          return { credits: { remaining: 12.4 } };
        }
        if (route === "claudeAccount.live.status") {
          return { accounts: claudeSignIn.accounts };
        }
        if (route === "workspace.chatgptAccount.live.status") {
          return {
            accounts: [{ id: "chatgpt-only", label: "sam@finchmail.example" }],
          };
        }
        if (route !== "workspace.models.live.claudeUsage") {
          return undefined;
        }
        await claudeUsage.read;
        return {
          reading: {
            readAt: new Date().toISOString(),
            windows: claudeUsage.windows,
          },
        };
      },
    },
  ),
}));

const onBasic: Status = {
  account: { state: "active", tier: "paid" },
  canSubscribe: false,
  features: {
    decisions: { available: true },
    models: { available: true },
    search: { available: true },
  },
  plan: "basic",
  subscription: { cancelAtPeriodEnd: false, status: "active" },
  trial: { state: "ended" },
  windows: [],
};
account.status = onBasic;

// What the picker offers has to be legible from the accessibility tree, since
// that tree is both what a screen reader announces and what an agent driving
// the app reads. The list holds one connection's models at a time, so the
// rail's buttons are named for the models they show: a picker whose tree read
// as one model with nowhere to go is what an agent driving Studio once
// concluded before working around the UI entirely.

const connection = (
  config: string,
  provider: "anthropic" | "claude-account" | "instrument" | "openrouter",
  providerName: string,
) => {
  const params = {
    provider,
    providerConfigId: AIProviderConfigIdSchema.parse(config),
  };
  return ({
    author = provider === "instrument" ? OUR_MODELS.author : "anthropic",
    canonicalId,
    name,
    replacedBy,
    restricted,
    tags = [],
  }: {
    author?: string;
    canonicalId: string;
    name: string;
    replacedBy?: string;
    restricted?: string;
    tags?: string[];
  }) =>
    AIGatewayModel.Schema.parse({
      author,
      canonicalId,
      features: ["inputText", "outputText", "tools"],
      name,
      params,
      providerId:
        canonicalId === "auto"
          ? OUR_MODELS.text.id
          : `${author}/${canonicalId}`,
      providerName,
      tags,
      ...(replacedBy && { replacedBy }),
      ...(restricted && {
        restricted: { message: restricted, reason: "plan" },
      }),
      uri: AIGatewayModelURI.fromModel({
        author,
        canonicalId: AIGatewayModel.CanonicalIdSchema.parse(canonicalId),
        params,
      }),
    });
};

const instrument = connection("instrument", "instrument", "Instrument");
const anthropic = connection("anthropic-key", "anthropic", "Anthropic");

const autoModel = instrument({
  canonicalId: "auto",
  name: "Auto",
  tags: ["recommended"],
});
const sonnet = anthropic({
  canonicalId: "claude-sonnet-5.5",
  name: "Claude Sonnet 5.5",
});
const olderSonnet = anthropic({
  canonicalId: "claude-sonnet-5",
  name: "Claude Sonnet 5",
  replacedBy: "claude-sonnet-5.5",
});

const models = [
  autoModel,
  sonnet,
  olderSonnet,
  anthropic({
    canonicalId: "claude-opus-5.5",
    name: "Claude Opus 5.5",
    restricted: "Claude Opus needs a paid plan.",
  }),
  anthropic({ canonicalId: "claude-haiku-4.5", name: "Claude Haiku 4.5" }),
];

/** Enough to fill the list past the height it would like to have. */
const manyModels = [
  ...models,
  ...Array.from({ length: 30 }, (_, index) =>
    anthropic({
      canonicalId: `claude-filler-${index}`,
      name: `Claude Filler ${index}`,
    }),
  ),
];

/** Enough that rendering all of them would be the whole cost of opening. */
const crowdedModels = [
  autoModel,
  ...Array.from({ length: 200 }, (_, index) =>
    anthropic({
      canonicalId: `claude-crowd-${index}`,
      name: `Claude Crowd ${index}`,
    }),
  ),
];

/** The list's scroll: the notice, the catalog toggle and the rows. */
function scrollOf(panel: Element) {
  const scroll = panel.querySelector("[data-slot=model-picker-scroll]");
  if (!(scroll instanceof HTMLElement)) {
    throw new TypeError("the panel is open without a scroll in it");
  }
  return scroll;
}

async function openPicker(
  selectedModel: AIGatewayModel.Type,
  props: Partial<React.ComponentProps<typeof ModelPicker>> = {},
) {
  await renderInBrowser(
    <ModelPicker
      models={models}
      modelURI={selectedModel.uri}
      onValueChange={vi.fn()}
      selectedModel={selectedModel}
      {...props}
    />,
  );
  await userEvent.click(page.getByRole("combobox", { name: "Model" }));
  return () => ariaSnapshot("[data-slot=command]");
}

describe("ModelPicker in a browser", () => {
  it("says under a search which connections it couldn't look through, each with its fix", async () => {
    const onAction = vi.fn();
    await openPicker(sonnet, {
      errors: [
        {
          config: {
            displayName: "OpenRouter",
            id: AIProviderConfigIdSchema.parse("openrouter-key"),
            type: "openrouter",
          },
          message: "no list",
          reason: "unknown",
        },
      ],
      onAction,
      onAddProvider: vi.fn(),
      signedOut: [{ at: 0, id: "me", type: "chatgpt-account" }],
    });
    await userEvent.fill(page.getByRole("combobox").last(), "zzzz");

    const openRouter = page.getByRole("region", { name: "OpenRouter" });
    await expect
      .element(openRouter.getByText("Couldn’t load models from OpenRouter"))
      .toBeVisible();
    await userEvent.click(
      openRouter.getByRole("button", { name: "Try again" }),
    );
    expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "retry" }),
    );
    await userEvent.click(
      page
        .getByRole("region", { name: "ChatGPT" })
        .getByRole("button", { name: "Sign in" }),
    );
    expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ accountId: "me", kind: "sign-in" }),
    );
  });

  it("marks the signed-out account in a plan's menu, and its trigger while another is open", async () => {
    const work = connection(
      "work",
      "claude-account",
      "work@example.com",
    )({ canonicalId: "claude-opus-5.5", name: "Claude Opus 5.5" });
    await openPicker(work, {
      models: [work],
      signedOut: [
        {
          at: 0,
          id: "home",
          label: "home@example.com",
          type: "claude-account",
        },
      ],
    });
    await userEvent.click(
      page.getByRole("button", {
        name: "Account: work@example.com, another account needs attention",
      }),
    );
    await userEvent.click(
      page.getByRole("menuitemcheckbox", {
        name: "home@example.com Signed out",
      }),
    );
    await expect
      .element(page.getByText("You’re signed out of Claude"))
      .toBeVisible();
  });

  it.each([
    { entry: { isLoading: true as const }, says: "Loading models…" },
    { entry: { isLocal: true as const }, says: "No models yet" },
  ])(
    "keeps a connection with nothing listed, saying $says",
    async ({ entry, says }) => {
      await openPicker(sonnet, {
        connections: [
          {
            id: AIProviderConfigIdSchema.parse("studio"),
            name: "LM Studio",
            type: "lmstudio",
            ...entry,
          },
        ],
      });
      await userEvent.click(
        page.getByRole("button", { name: "LM Studio models" }),
      );
      await expect.element(page.getByText(says)).toBeVisible();
    },
  );

  it("keeps the caret in the search when a provider is clicked", async () => {
    await openPicker(sonnet);
    await userEvent.click(
      page.getByRole("button", { name: "Instrument models" }),
    );
    await userEvent.keyboard("haiku");
    await expect
      .element(page.getByRole("combobox", { name: "Search models" }))
      .toHaveValue("haiku");
  });

  it("keeps the caret in the search when Show all models is clicked", async () => {
    const recommended = anthropic({
      canonicalId: "claude-opus-5.6",
      name: "Claude Opus 5.6",
      tags: ["recommended"],
    });
    await openPicker(recommended, { models: [recommended, ...manyModels] });
    await userEvent.click(page.getByText("Show all models"));
    await expect
      .element(page.getByText("Show all models"))
      .not.toBeInTheDocument();
    await userEvent.keyboard("haiku");
    await expect
      .element(page.getByRole("combobox", { name: "Search models" }))
      .toHaveValue("haiku");
  });

  it("offers no way to add a provider for another computer's models", async () => {
    await openPicker(sonnet, { isOtherComputer: true, onAddProvider: vi.fn() });
    await expect
      .element(page.getByRole("navigation", { name: "AI providers" }))
      .toBeVisible();
    expect(
      page.getByRole("button", { name: "Add a provider" }).elements(),
    ).toEqual([]);
    expect(page.getByRole("button", { name: /^Manage/ }).elements()).toEqual(
      [],
    );
  });

  it("opens with nothing connected to one way to add a provider, with no search or rail", async () => {
    const onAddProvider = vi.fn();
    await renderInBrowser(
      <ModelPicker
        models={[]}
        onAddProvider={onAddProvider}
        onValueChange={vi.fn()}
      />,
    );
    const trigger = page.getByRole("combobox", { name: "Model" });
    await expect.element(trigger).toHaveTextContent("Add a provider");
    await userEvent.click(trigger);

    await expect.element(page.getByText("No AI provider yet")).toBeVisible();
    expect(document.querySelector("[data-slot=command]")).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Add a provider" }));
    expect(onAddProvider).toHaveBeenCalledOnce();
    await expect
      .element(page.getByText("No AI provider yet"))
      .not.toBeInTheDocument();
  });

  it.each([
    { listed: models, state: "beside the others" },
    { listed: [], state: "with nothing else listed" },
  ])(
    "shows the chosen model's connection $state while it is not connected, with the way back",
    async ({ listed }) => {
      const onAction = vi.fn();
      const gone = connection(
        "claude-account",
        "claude-account",
        "Claude",
      )({
        canonicalId: "claude-opus-5.5",
        name: "Claude Opus 5.5",
      });
      await openPicker(gone, {
        models: listed,
        notice: noticeFor(
          readModelStatus({
            dismissedOffers: new Set(),
            models: listed,
            modelURI: gone.uri,
            providerNames: new Map([["claude-account", "Claude"]]),
          }),
        ),
        onAction,
        selectedModel: undefined,
      });
      await expect
        .element(
          page.getByRole("button", {
            name: "Claude models (has the chosen model)",
          }),
        )
        .toHaveAttribute("aria-current", "true");
      await userEvent.click(
        page.getByRole("button", { name: "Connect Claude" }),
      );
      expect(onAction).toHaveBeenCalledWith(
        expect.objectContaining({ account: "claude-account", kind: "sign-in" }),
      );
    },
  );

  it("says what an OpenRouter key has left, beside the way to its page", async () => {
    const opus = connection(
      "key",
      "openrouter",
      "OpenRouter",
    )({ canonicalId: "claude-opus-5.6", name: "Claude Opus 5.6" });
    await openPicker(opus, {
      connections: [
        {
          billingURL: "https://openrouter.ai/settings/credits",
          id: AIProviderConfigIdSchema.parse("key"),
          name: "OpenRouter",
          type: "openrouter",
        },
      ],
      models: [opus],
    });

    await expect.element(page.getByText("$12.40 remaining")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "View balance" }))
      .toBeVisible();
  });

  it("lists a plan's accounts as one entry, switched over the list, with usage under it", async () => {
    claudeUsage.windows = [
      { label: "5-hour", used: 38 },
      { label: "Weekly", used: 92 },
      { label: "Opus weekly", used: 10 },
    ];
    const home = connection("claude-home", "claude-account", "sam@example.com");
    const work = connection(
      "claude-work",
      "claude-account",
      "sam@work.example",
    );
    const homeSonnet = home({
      canonicalId: "claude-sonnet-5.5",
      name: "Claude Sonnet 5.5",
    });
    const workHaiku = work({
      canonicalId: "claude-haiku-4.5",
      name: "Claude Haiku 4.5",
    });
    const onValueChange = vi.fn();
    await openPicker(workHaiku, {
      models: [autoModel, homeSonnet, workHaiku],
      onValueChange,
    });

    const rail = page.getByRole("navigation", { name: "AI providers" });
    await expect
      .element(rail.getByRole("button", { name: /^Claude account models/ }))
      .toHaveAttribute("aria-current", "true");
    expect(
      rail.getByRole("button", { name: /models/ }).elements(),
    ).toHaveLength(2);
    await expect
      .element(page.getByRole("option", { name: /Claude Haiku 4\.5/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole("meter", { name: "This week usage" }))
      .toHaveAttribute("aria-valuenow", "92");
    await expect.element(page.getByText("92% used")).toBeVisible();
    await expect.element(page.getByText("10% used")).not.toBeInTheDocument();

    await userEvent.click(
      page.getByRole("button", { name: "Account: sam@work.example" }),
    );
    await userEvent.click(
      page.getByRole("menuitemcheckbox", { name: /^sam@example\.com/ }),
    );
    await expect
      .element(page.getByRole("option", { name: /Claude Sonnet 5\.5/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Account: sam@example.com" }))
      .toBeVisible();
    // That account has no Haiku to move to.
    expect(onValueChange).not.toHaveBeenCalled();

    await userEvent.click(
      page.getByRole("button", { name: "Manage Claude account" }),
    );
    expect(getDefaultStore().get(pageRequestAtom)).toEqual({
      settings: { setting: "claude-account", tab: "Providers" },
    });
  });

  describe("with two Claude accounts that list the chosen model", () => {
    const opus = { canonicalId: "claude-opus-5.5", name: "Claude Opus 5.5" };
    const home = connection(
      "claude-home",
      "claude-account",
      "sam@finchmail.example",
    )(opus);
    const work = connection(
      "claude-work",
      "claude-account",
      "sam@harborline.example",
    )(opus);
    const choice = {
      effort: "high",
      model: "claude-opus-5.5",
      provider: "claude-account",
    } as ModelChoice;
    const onValueChange = vi.fn();

    /** The picker as a chat has it, on `home`, with what is picked chosen. */
    function ChatPicker() {
      const [uri, setURI] = useState(home.uri);
      return (
        <ModelPicker
          choice={choice}
          models={[home, work]}
          modelURI={uri}
          onValueChange={(next, picked) => {
            onValueChange(next, picked);
            setURI(next);
          }}
          selectedModel={[home, work].find((model) => model.uri === uri)}
        />
      );
    }
    const accounts = () =>
      page.getByRole("button", { name: "Account: sam@finchmail.example" });

    beforeEach(async () => {
      onValueChange.mockReset();
      claudeSignIn.cancel.mockClear();
      claudeSignIn.start.mockClear();
      claudeUsage.windows = [{ label: "5-hour", used: 18 }];
      claudeSignIn.accounts = [
        {
          id: "claude-home",
          kind: "signed-in",
          label: "sam@finchmail.example",
          plan: "pro",
        },
        {
          id: "claude-work",
          kind: "signed-in",
          label: "sam@harborline.example",
          plan: "Max",
        },
      ];
      await renderInBrowser(<ChatPicker />);
      await userEvent.click(page.getByRole("combobox", { name: "Model" }));
    });

    it("moves to the same model on the account chosen by keyboard, with its choice, and stays up", async () => {
      accounts().element().focus();
      await userEvent.keyboard("{Enter}");
      const item = (name: RegExp) =>
        page.getByRole("menuitemcheckbox", { name });
      await expect.element(item(/^sam@finchmail/)).toHaveFocus();
      await userEvent.keyboard("{ArrowDown}");
      await expect.element(item(/^sam@harborline/)).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(onValueChange.mock.calls).toEqual([[work.uri, { choice }]]);
      await expect
        .element(
          page.getByRole("button", { name: "Account: sam@harborline.example" }),
        )
        .toHaveFocus();
      await expect
        .element(page.getByRole("option", { name: /Claude Opus 5\.5.*chosen/ }))
        .toBeVisible();
    });

    it("closes only the menu on Escape, and changes nothing", async () => {
      await userEvent.click(accounts());
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
      await expect.element(accounts()).toBeVisible();
      expect(onValueChange).not.toHaveBeenCalled();
    });

    it("signs in to another account in place, says it waits, and stops on Cancel", async () => {
      await userEvent.click(accounts());
      await userEvent.click(
        page.getByRole("menuitem", { name: "Add Another Account…" }),
      );
      expect(claudeSignIn.start).toHaveBeenCalledWith(
        expect.objectContaining({ another: true, opensIn: "external" }),
        expect.anything(),
      );
      await expect
        .element(page.getByText("Finish signing in with your browser"))
        .toBeVisible();
      await userEvent.click(accounts());
      await expect
        .element(page.getByRole("menuitem", { name: "Add Another Account…" }))
        .toHaveAttribute("aria-disabled", "true");
      await userEvent.keyboard("{Escape}");

      await userEvent.click(page.getByRole("button", { name: "Cancel" }));
      expect(claudeSignIn.cancel).toHaveBeenCalledOnce();
      await expect
        .element(page.getByText("Finish signing in with your browser"))
        .not.toBeInTheDocument();
      expect(onValueChange).not.toHaveBeenCalled();
    });
  });

  it("names the chosen model's account in the reply box and Settings, with its address on hover", async () => {
    const opus = { canonicalId: "claude-opus-5.5", name: "Claude Opus 5.5" };
    const home = connection("claude-home", "claude-account", "Personal")(opus);
    const work = connection("claude-work", "claude-account", "Work")(opus);
    claudeSignIn.accounts = [
      {
        email: "sam@finchmail.example",
        id: "claude-home",
        kind: "signed-in",
        label: "Personal",
        plan: "pro",
      },
    ];
    const picker = (look?: "select") => (
      <ModelPicker
        look={look}
        models={[home, work]}
        modelURI={home.uri}
        onValueChange={vi.fn()}
        selectedModel={home}
      />
    );
    await renderInBrowser(
      <>
        <div data-testid="box">{picker()}</div>
        <div data-testid="settings">{picker("select")}</div>
      </>,
    );
    await expect
      .element(page.getByTestId("box"))
      .toHaveTextContent("Claude Opus 5.5 · Personal");
    await expect
      .element(page.getByTestId("settings"))
      .toHaveTextContent("Claude Opus 5.5 · Personal");
    await userEvent.hover(page.getByTestId("box").getByText(/^Claude Opus/));
    await expect
      .element(page.getByRole("tooltip"))
      .toHaveTextContent("Personal · sam@finchmail.example");
  });

  describe("with one Claude account", () => {
    beforeEach(() => {
      claudeSignIn.accounts = [
        {
          id: "claude-only",
          kind: "signed-in",
          label: "sam@finchmail.example",
          plan: "pro",
        },
      ];
    });

    it("has no account menu, and leaves the address out even where the connection is called by it", async () => {
      const byAddress = connection(
        "claude-only",
        "claude-account",
        "sam@finchmail.example",
      )({ canonicalId: "claude-haiku-4.5", name: "Claude Haiku 4.5" });
      await openPicker(byAddress, { models: [sonnet, byAddress] });
      await expect
        .element(page.getByRole("option", { name: /Claude Haiku 4\.5/ }))
        .toBeVisible();
      expect(
        page.getByRole("button", { name: /^Account:/ }).elements(),
      ).toEqual([]);
      expect(document.body.textContent).not.toContain("sam@finchmail.example");
    });

    it("leaves the address out once a ChatGPT account's status is loaded too", async () => {
      const lone = connection(
        "claude-only",
        "claude-account",
        "Claude account",
      )({ canonicalId: "claude-haiku-4.5", name: "Claude Haiku 4.5" });
      // What Settings' cards read, which the picker shares a cache with.
      const StatusReader = () => {
        const claude = useQuery(
          rpcClient.claudeAccount.live.status.experimental_liveOptions(),
        );
        const chatgpt = useQuery(
          rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions(),
        );
        return claude.data && chatgpt.data ? <p>Accounts loaded</p> : null;
      };
      await renderInBrowser(
        <>
          <StatusReader />
          <div data-testid="settings">
            <ModelPicker
              look="select"
              models={[lone]}
              modelURI={lone.uri}
              onValueChange={vi.fn()}
              selectedModel={lone}
            />
          </div>
        </>,
      );
      await expect.element(page.getByText("Accounts loaded")).toBeVisible();
      await expect
        .element(page.getByTestId("settings"))
        .toHaveTextContent("Claude Haiku 4.5");
    });
  });

  it("shows each account's plan and usage, in a menu that keeps its size", async () => {
    let settle = () => {};
    claudeUsage.read = new Promise((resolve) => {
      settle = resolve;
    });
    claudeUsage.windows = [{ label: "5-hour", used: 18 }];
    const ids = ["claude-one", "claude-two", "claude-three"];
    claudeSignIn.accounts = ids.map((id) => ({
      id,
      kind: "signed-in",
      label: `${id}@finchmail.example`,
      plan: "max",
    }));
    const listed = ids.map((id) =>
      connection(
        id,
        "claude-account",
        id,
      )({
        canonicalId: "claude-opus-5.5",
        name: "Claude Opus 5.5",
      }),
    );
    const [first] = listed;
    if (!first) {
      throw new Error("no account");
    }
    await openPicker(first, { models: listed });
    await userEvent.click(page.getByRole("button", { name: /^Account:/ }));
    const menu = page.getByRole("menu");
    await expect
      .element(page.getByText("Max", { exact: true }).last())
      .toBeVisible();
    const size = () => {
      const { height, width } = menu.element().getBoundingClientRect();
      return { height, width };
    };
    const before = size();

    settle();
    claudeUsage.read = undefined;
    await expect
      .element(page.getByText("Max · 18% used this session").nth(2))
      .toBeVisible();
    expect(size()).toEqual(before);
  });

  it.each([
    [
      "a key",
      () => sonnet,
      "Manage Anthropic",
      { setting: "provider:anthropic-key", tab: "Providers" },
    ],
    ["Instrument", () => autoModel, "Account settings", { tab: "Account" }],
  ])(
    "opens the settings of %s from the gear on its rail entry, by keyboard too",
    async (_kind, model, name, settings) => {
      await openPicker(model(), { models: [autoModel, sonnet] });
      page.getByRole("button", { name }).element().focus();
      await userEvent.keyboard("{Enter}");
      expect(getDefaultStore().get(pageRequestAtom)).toEqual({ settings });
      await expect
        .element(page.getByRole("navigation", { name: "AI providers" }))
        .not.toBeInTheDocument();
    },
  );

  // An account whose plan has no session limit drew both meters empty while
  // its read was out, then dropped to one.
  it("draws no meters until a Claude account's usage is read", async () => {
    let settle = () => {};
    claudeUsage.read = new Promise((resolve) => {
      settle = resolve;
    });
    claudeUsage.windows = [{ label: "Weekly", used: 40 }];
    const haiku = connection(
      "claude-pending",
      "claude-account",
      "sam@example.com",
    )({ canonicalId: "claude-haiku-4.5", name: "Claude Haiku 4.5" });
    await openPicker(haiku, { models: [autoModel, haiku] });
    await expect
      .element(page.getByRole("option", { name: /Claude Haiku 4\.5/ }))
      .toBeVisible();
    expect(page.getByRole("meter").elements()).toHaveLength(0);

    settle();
    claudeUsage.read = undefined;
    await expect
      .element(page.getByRole("meter", { name: "This week usage" }))
      .toHaveAttribute("aria-valuenow", "40");
    expect(page.getByRole("meter").elements()).toHaveLength(1);
  });

  it("names another computer's account in the reply box, and shows each one's usage in the menu", async () => {
    const opus = { canonicalId: "claude-opus-5.5", name: "Claude Opus 5.5" };
    const [home, work] = ["Home", "Work"].map((name) =>
      connection(`there:${name}`, "claude-account", name)(opus),
    ) as [AIGatewayModel.Type, AIGatewayModel.Type]; // two in, two out
    const using = (used: number) => ({
      readAt: new Date().toISOString(),
      windows: [{ label: "5-hour", used }],
    });
    await openPicker(work, {
      isOtherComputer: true,
      models: [home, work],
      usageThere: new Map([
        ["there:Home", using(18)],
        ["there:Work", using(62)],
      ]),
    });
    await expect
      .element(page.getByRole("combobox", { name: "Model" }))
      .toHaveTextContent("Claude Opus 5.5 · Work");
    await userEvent.click(page.getByRole("button", { name: "Account: Work" }));
    expect(
      page
        .getByRole("menuitemcheckbox")
        .elements()
        .map((item) => item.textContent),
    ).toEqual(["Home18% used this session", "Work62% used this session"]);
  });

  it("shows another computer's usage as it last said, saying when it is an old one and leaving out a limit that has reset", async () => {
    const haiku = connection(
      "there:claude-account",
      "claude-account",
      "sam@example.com",
    )({ canonicalId: "claude-haiku-4.5", name: "Claude Haiku 4.5" });
    const hoursFromNow = (hours: number) =>
      new Date(Date.now() + hours * 60 * 60_000).toISOString();
    await openPicker(haiku, {
      isOtherComputer: true,
      models: [haiku],
      usageThere: new Map([
        [
          "there:claude-account",
          {
            readAt: hoursFromNow(-2),
            windows: [
              { label: "5-hour", resetsAt: hoursFromNow(-1), used: 97 },
              { label: "Weekly", resetsAt: hoursFromNow(48), used: 88 },
            ],
          },
        ],
      ]),
    });
    await expect
      .element(page.getByRole("meter", { name: "This week usage" }))
      .toHaveAttribute("aria-valuenow", "88");
    expect(page.getByRole("meter").elements()).toHaveLength(1);
    await expect.element(page.getByText(/^Updated /)).toBeVisible();
  });

  it("opens on Instrument with Auto chosen, the rail naming where the rest are", async () => {
    const tree = await openPicker(autoModel);
    expect(await tree()).toMatchInlineSnapshot(`
      "- combobox "Search models" [expanded]
      - navigation "AI providers":
        - button "Instrument models (has the chosen model)":
          - img
          - text: Instrument models (has the chosen model)
        - button "Account settings"
        - button "Anthropic models":
          - img
          - text: Anthropic models
        - button "Add a provider"
      - listbox "Suggestions":
        - img
        - text: Auto Recommended Included with your plan
        - option "Auto (chosen)" [selected]: In use
      - paragraph:
        - text: Chats aren’t stored on Instrument servers or used to train AI.
        - link "Privacy":
          - /url: https://instrument.work/privacy"
    `);
  });

  it("ends only Instrument's own list on what its servers do with a chat", async () => {
    await openPicker(sonnet);
    await expect
      .element(page.getByRole("link", { name: "Privacy" }))
      .not.toBeInTheDocument();
    await userEvent.click(
      page.getByRole("button", { name: "Instrument models" }),
    );
    await expect
      .element(page.getByRole("link", { name: "Privacy" }))
      .toBeVisible();
  });

  it.each([
    {
      expected: "AutoRecommendedIncluded with your free trialIn use",
      state: "the trial",
      status: {
        account: { state: "active", tier: "trial" },
        canSubscribe: true,
        features: onBasic.features,
        plan: "trial",
        trial: { state: "active" },
        windows: [],
      } satisfies Status,
    },
  ])("says what includes Auto on $state", async ({ expected, status }) => {
    account.status = status;
    try {
      await openPicker(autoModel);
      const row = document.querySelector("[data-slot=command] [role=listbox]");
      expect(row?.textContent).toContain(expected);
      expect(row?.textContent).not.toContain("Included with your plan");
    } finally {
      account.status = onBasic;
    }
  });

  const freeAllowance = (
    state: string,
    next: { action: string; label: string; page?: string },
  ): Status => ({
    account: { next, state, tier: "free" },
    canSubscribe: true,
    features: onBasic.features,
    plan: "free",
    trial: { state: state === "trial-ended" ? "ended" : "available" },
    windows: [],
  });
  const ourLineup = () => [
    autoModel,
    instrument({ canonicalId: "claude", name: "Claude" }),
  ];

  it("offers the free trial in place of models it can't use yet", async () => {
    account.status = freeAllowance("plan-required", {
      action: "start-trial",
      label: "Start free trial",
    });
    try {
      const tree = await openPicker(autoModel, { models: ourLineup() });
      expect(await tree()).toMatchInlineSnapshot(`
        "- combobox "Search models" [expanded]
        - navigation "AI providers":
          - button "Instrument models (has the chosen model)":
            - img
            - text: Instrument models (has the chosen model)
          - button "Account settings"
          - button "Add a provider"
        - listbox "Suggestions":
          - paragraph: Start your free trial to use Instrument’s AI models.
          - paragraph: Use Instrument Auto or Claude during your trial period.
          - button "Start free trial""
      `);
    } finally {
      account.status = onBasic;
    }
  });

  it("offers a plan in place of models once the trial has ended", async () => {
    account.status = freeAllowance("trial-ended", {
      action: "choose-plan",
      label: "Choose a plan",
    });
    try {
      const tree = await openPicker(autoModel, { models: ourLineup() });
      expect(await tree()).toMatchInlineSnapshot(`
        "- combobox "Search models" [expanded]
        - navigation "AI providers":
          - button "Instrument models (has the chosen model)":
            - img
            - text: Instrument models (has the chosen model)
          - button "Account settings"
          - button "Add a provider"
        - listbox "Suggestions":
          - paragraph: Your free trial has ended.
          - paragraph: Choose a plan to use Instrument Auto and Claude in Instrument.
          - button "Choose a plan""
      `);
    } finally {
      account.status = onBasic;
    }
  });

  it("names no models beside a step that isn't a plan or a trial", async () => {
    account.status = freeAllowance("seat-unassigned", {
      action: "open-team",
      label: "Open team",
      page: "/team",
    });
    try {
      const tree = await openPicker(autoModel, { models: ourLineup() });
      expect(await tree()).toMatchInlineSnapshot(`
        "- combobox "Search models" [expanded]
        - navigation "AI providers":
          - button "Instrument models (has the chosen model)":
            - img
            - text: Instrument models (has the chosen model)
          - button "Account settings"
          - button "Add a provider"
        - listbox "Suggestions":
          - paragraph: You can’t use Instrument’s AI models right now.
          - button "Open team""
      `);
    } finally {
      account.status = onBasic;
    }
  });

  it("names what a plan includes when the title already asks for one", async () => {
    account.status = freeAllowance("plan-required", {
      action: "choose-plan",
      label: "Choose a plan",
    });
    try {
      const tree = await openPicker(autoModel, { models: ourLineup() });
      expect(await tree()).toMatchInlineSnapshot(`
        "- combobox "Search models" [expanded]
        - navigation "AI providers":
          - button "Instrument models (has the chosen model)":
            - img
            - text: Instrument models (has the chosen model)
          - button "Account settings"
          - button "Add a provider"
        - listbox "Suggestions":
          - paragraph: Choose a plan to use Instrument’s AI models.
          - paragraph: Every plan includes Instrument Auto and Claude.
          - button "Choose a plan""
      `);
    } finally {
      account.status = onBasic;
    }
  });

  it("leaves Instrument's models out of a search while the account can't use them", async () => {
    account.status = freeAllowance("plan-required", {
      action: "start-trial",
      label: "Start free trial",
    });
    try {
      await openPicker(autoModel);
      await userEvent.keyboard("auto");
      const list = document.querySelector("[data-slot=command] [role=listbox]");
      expect(list?.textContent ?? "").not.toContain("Auto");
    } finally {
      account.status = onBasic;
    }
  });

  it("lists Auto as the first row of the lineup, with no line saying what includes it", async () => {
    const lineup = [
      autoModel,
      instrument({ canonicalId: "grok", name: "Grok" }),
    ];
    const tree = await openPicker(autoModel, { models: lineup });
    expect(await tree()).toMatchInlineSnapshot(`
      "- combobox "Search models" [expanded]
      - navigation "AI providers":
        - button "Instrument models (has the chosen model)":
          - img
          - text: Instrument models (has the chosen model)
        - button "Account settings"
        - button "Add a provider"
      - listbox "Suggestions":
        - option "Auto Recommended (chosen)" [selected]:
          - img
          - text: Auto Recommended (chosen)
        - option "Grok":
          - img
          - text: Grok
      - paragraph:
        - text: Chats aren’t stored on Instrument servers or used to train AI.
        - link "Privacy":
          - /url: https://instrument.work/privacy"
    `);
  });

  it("lists Instrument's lineup by brand, each over its family, as the gateway describes it", async () => {
    const lineup = [
      { ...autoModel, note: "Picks a model for each turn." },
      {
        ...instrument({
          canonicalId: "claude",
          name: "Claude",
          tags: ["recommended"],
        }),
        family: "Claude Haiku",
        maker: "anthropic",
        note: "Fast on short edits.",
      },
      {
        ...instrument({ canonicalId: "grok", name: "Grok" }),
        family: "Latest Grok",
        maker: "xai",
      },
    ];
    const tree = await openPicker(autoModel, { models: lineup });
    expect(await tree()).toMatchInlineSnapshot(`
      "- combobox "Search models" [expanded]
      - navigation "AI providers":
        - button "Instrument models (has the chosen model)":
          - img
          - text: Instrument models (has the chosen model)
        - button "Account settings"
        - button "Add a provider"
      - listbox "Suggestions":
        - option "Auto Recommended Picks a model for each turn. (chosen)" [selected]:
          - img
          - text: Auto Recommended Picks a model for each turn. (chosen)
        - option "Claude Recommended Fast on short edits. Claude Haiku"
        - option "Grok Latest Grok"
      - paragraph:
        - text: Chats aren’t stored on Instrument servers or used to train AI.
        - link "Privacy":
          - /url: https://instrument.work/privacy"
    `);
  });

  it("opens on the chosen model's connection, older and restricted models saying why", async () => {
    const tree = await openPicker(sonnet);
    expect(await tree()).toMatchInlineSnapshot(`
      "- combobox "Search models" [expanded]
      - navigation "AI providers":
        - button "Instrument models":
          - img
          - text: Instrument models
        - button "Anthropic models (has the chosen model)":
          - img
          - text: Anthropic models (has the chosen model)
        - button "Manage Anthropic"
        - button "Add a provider"
      - listbox "Suggestions":
        - text: Latest
        - option "Claude Haiku 4.5" [selected]
        - option "Claude Sonnet 5.5 (chosen)"
        - text: Older versions
        - option "Claude Sonnet 5 Replaced by Claude Sonnet 5.5"
        - text: Requires a paid plan
        - option "Claude Opus 5.5 Claude Opus needs a paid plan." [disabled]"
    `);
  });

  it("offers the newer release on the chosen row, and its button switches", async () => {
    const onAction = vi.fn();
    const notice = noticeFor(
      readModelStatus({
        dismissedOffers: new Set(),
        models,
        modelURI: olderSonnet.uri,
      }),
    );
    await openPicker(olderSonnet, { notice, onAction });

    await userEvent.click(
      page.getByRole("button", { name: "Switch", exact: true }),
    );
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "switch", model: sonnet }),
    );
  });

  // The list lights its first item whether or not anything has been pointed at,
  // which read as a row being pointed at before the panel was touched.
  it("tints no row but the chosen one until the panel is used", async () => {
    await openPicker(olderSonnet);

    const tinted = () =>
      [...document.querySelectorAll("[role=option]")]
        .filter((row) => !row.hasAttribute("data-chosen"))
        .filter(
          (row) => getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)",
        )
        .map((row) => row.textContent);

    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(tinted()).toEqual([]);

    await userEvent.hover(
      page.getByRole("option", { name: "Claude Haiku 4.5" }),
    );
    await expect.poll(tinted).toEqual(["Claude Haiku 4.5"]);
  });

  it("shows the details card of the row the arrow keys stop on", async () => {
    await openPicker(sonnet, { models: [sonnet, olderSonnet] });
    const card = () =>
      document.querySelector("[data-slot=model-details-card]")?.textContent ??
      null;
    await expect
      .element(page.getByRole("option", { name: /^Claude Sonnet 5\.5/ }))
      .toBeVisible();
    expect(card()).toBeNull();

    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(card).toMatch(/^Claude Sonnet 5Anthropic/);
    // Typing hands the list back to the search.
    await userEvent.keyboard("c");
    await expect.poll(card).toBeNull();
  });

  it("moves one details card from row to row, for the pointer and the keys", async () => {
    const haiku = anthropic({
      canonicalId: "claude-haiku-4.5",
      name: "Claude Haiku 4.5",
    });
    await openPicker(sonnet, { models: [sonnet, olderSonnet, haiku] });
    const cards = () => [
      ...document.querySelectorAll("[data-slot=hover-card-content]"),
    ];
    const olderRow = /^Claude Sonnet 5(?!\.)/;
    const chosenRow = /^Claude Sonnet 5\.5/;
    const haikuRow = /^Claude Haiku 4\.5/;
    /** What the card eases on its way to its next place; the setup zeroes the time. */
    const slide = () => {
      const box = cards()[0]?.parentElement;
      return box ? getComputedStyle(box).transitionProperty : undefined;
    };
    let most = 0;
    const observer = new MutationObserver(() => {
      most = Math.max(most, cards().length);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => {
      observer.disconnect();
    });
    const besideRow = (name: RegExp) => {
      const row = page.getByRole("option", { name }).element();
      const card = cards()[0];
      return card
        ? Math.round(
            card.getBoundingClientRect().top - row.getBoundingClientRect().top,
          )
        : undefined;
    };

    await userEvent.hover(page.getByRole("option", { name: olderRow }));
    await expect.poll(() => besideRow(olderRow)).toBe(-12);
    expect(slide()).toBe("all");
    const [first] = cards();

    await userEvent.hover(page.getByRole("option", { name: haikuRow }));
    await expect
      .poll(() => cards()[0]?.textContent)
      .toMatch(/^Claude Haiku 4\.5/);
    await expect.poll(() => besideRow(haikuRow)).toBe(-12);

    expect(slide()).toBe("transform");

    // The keys take the card from a row the pointer still rests on.
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => besideRow(chosenRow)).toBe(-12);
    expect(cards()).toEqual([first]);
    expect(most).toBe(1);

    // Escape puts the card away and leaves the picker open.
    await userEvent.keyboard("{Escape}");
    await expect.poll(cards).toEqual([]);
    await expect
      .element(page.getByRole("option", { name: haikuRow }))
      .toBeVisible();
  });

  // Any pointer movement in the panel used to count as using it, so crossing
  // the provider rail on the way to a row lit the first row beside the chosen
  // one.
  it("tints no row while the pointer is on the provider rail", async () => {
    await openPicker(olderSonnet);

    await userEvent.hover(
      page
        .getByRole("navigation", { name: "AI providers" })
        .getByRole("button")
        .first(),
    );
    const tinted = [...document.querySelectorAll("[role=option]")]
      .filter((row) => !row.hasAttribute("data-chosen"))
      .filter(
        (row) => getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)",
      );
    expect(tinted).toEqual([]);
  });

  // The rule that keeps the list's untouched highlight from showing also took
  // the Use Auto button's own fill, leaving white words on nothing.
  it("draws Use Auto filled before the panel is touched", async () => {
    await renderInBrowser(
      <ModelPicker models={[autoModel]} onValueChange={vi.fn()} />,
    );
    await userEvent.click(page.getByRole("combobox", { name: "Model" }));

    const button = page.getByRole("option", { name: "Use Auto" });
    await expect.element(button).toBeVisible();
    expect(getComputedStyle(button.element()).backgroundColor).not.toBe(
      "rgba(0, 0, 0, 0)",
    );
  });

  // The mark is an inline box, so a block wrapper sets it on the text baseline
  // and leaves room for descenders under it, which centering the wrapper on
  // the name then shows as the mark riding a pixel or two high.
  it("centers the provider's mark on the model's name", async () => {
    await renderInBrowser(
      <ModelPicker
        models={models}
        modelURI={sonnet.uri}
        onValueChange={vi.fn()}
        selectedModel={sonnet}
      />,
    );
    const trigger = page.getByRole("combobox", { name: "Model" }).element();
    const mark = trigger.querySelector("svg");
    const name = page.getByText(sonnet.name).element();
    if (!mark) throw new TypeError("the trigger has no provider mark");

    const middle = (rect: DOMRect) => rect.top + rect.height / 2;
    expect(
      Math.abs(
        middle(mark.getBoundingClientRect()) -
          middle(name.getBoundingClientRect()),
      ),
    ).toBeLessThan(0.5);
  });

  it("will not pick a model the user cannot run", async () => {
    const onValueChange = vi.fn();
    await openPicker(sonnet, { onValueChange });

    const opus = page.getByRole("option", { name: /Claude Opus 5.5/ });
    await expect.element(opus).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(opus, { force: true });
    expect(onValueChange).not.toHaveBeenCalled();
  });

  // The list is the one part of the panel with room to give, and nothing else
  // was giving it a ceiling: the panel took the height its contents wanted and
  // hung off the top and bottom of the window.
  it("stays inside a short window with the list open", async () => {
    await page.viewport(640, 450);
    onTestFinished(() => page.viewport(1280, 900));

    await renderInBrowser(
      // Far enough down the window that neither side of the trigger has room
      // for the full panel, which is what it has to notice.
      <div style={{ paddingTop: 200 }}>
        <ModelPicker
          models={manyModels}
          modelURI={sonnet.uri}
          onValueChange={vi.fn()}
          selectedModel={sonnet}
        />
      </div>,
    );

    await userEvent.click(page.getByRole("combobox", { name: "Model" }));

    const panel = page.getByRole("dialog");
    await expect.element(panel).toBeVisible();

    const viewportHeight = document.documentElement.clientHeight;
    await expect
      .poll(() => Math.round(panel.element().getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(viewportHeight);

    const { height, top } = panel.element().getBoundingClientRect();
    expect(top).toBeGreaterThanOrEqual(0);
    expect(height).toBeLessThanOrEqual(viewportHeight);

    // Fitting is only half of it: the panel clips what overflows it, so one
    // that kept its full height would pass everything above while hiding its
    // last rows behind an edge with no way to reach them.
    const scroll = scrollOf(panel.element());
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
  });

  // The panel's height comes from a variable Radix publishes once it has
  // measured, which is after the first paint -- and a `max-height` reading a
  // variable that is not there yet is not a loose cap but no cap at all. The
  // list measures the unbounded panel it is sitting in, concludes that all of
  // it is on screen, and renders every row.
  it("renders only the rows that fit, from the first open", async () => {
    await renderInBrowser(
      <ModelPicker
        models={crowdedModels}
        modelURI={crowdedModels[1]?.uri}
        onValueChange={vi.fn()}
        selectedModel={crowdedModels[1]}
      />,
    );

    // The high-water mark rather than the count at the end, because the cap
    // does arrive: a panel that rendered all 200 rows on its first paint has
    // thrown them away again by the time it settles.
    let peak = 0;
    const observer = new MutationObserver(() => {
      peak = Math.max(
        peak,
        document.querySelectorAll("[data-slot=model-list] > [data-index]")
          .length,
      );
    });
    observer.observe(document.body, { childList: true, subtree: true });

    await userEvent.click(page.getByRole("combobox", { name: "Model" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    observer.disconnect();

    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(crowdedModels.length / 4);
  });

  // A long catalog opens on what we recommend, and a chosen model outside that
  // used to open the picker on a list without it: nothing chosen in sight, as
  // though the choice had been lost.
  it("opens a list whole when the chosen model is not a recommendation", async () => {
    const catalog = [
      autoModel,
      ...Array.from({ length: 30 }, (_, index) =>
        anthropic({
          canonicalId: `claude-catalog-${index}`,
          name: `Claude Catalog ${index}`,
          tags: index < 3 ? ["recommended"] : [],
        }),
      ),
    ];
    const chosen = catalog[20];
    if (!chosen) {
      throw new TypeError("the catalog is shorter than expected");
    }
    await renderInBrowser(
      <ModelPicker
        models={catalog}
        modelURI={chosen.uri}
        onValueChange={vi.fn()}
        selectedModel={chosen}
      />,
    );
    await userEvent.click(page.getByRole("combobox", { name: "Model" }));

    await expect
      .element(page.getByRole("option", { name: `${chosen.name} (chosen)` }))
      .toBeInViewport();
    await expect
      .element(page.getByRole("option", { name: "Show fewer" }))
      .toBeInTheDocument();
  });

  it("opens scrolled to a chosen model far down a long list", async () => {
    const chosen = crowdedModels[150];
    if (!chosen) {
      throw new TypeError("the crowd is shorter than expected");
    }
    await renderInBrowser(
      <ModelPicker
        models={crowdedModels}
        modelURI={chosen.uri}
        onValueChange={vi.fn()}
        selectedModel={chosen}
      />,
    );
    await userEvent.click(page.getByRole("combobox", { name: "Model" }));

    await expect
      .element(page.getByRole("option", { name: `${chosen.name} (chosen)` }))
      .toBeInViewport();
  });
});

describe("a model's choices", () => {
  const choices: AIGatewayModel.Type["choices"] = {
    defaultLabel: "Medium",
    efforts: [
      { id: "medium", label: "Medium" },
      { description: "Takes its time", id: "high", label: "High" },
    ],
    fast: { off: { note: "Fast is off.", row: "Usage credits are off" } },
  };
  const thinks: AIGatewayModel.Type = { ...sonnet, choices };
  const opus: AIGatewayModel.Type = {
    ...anthropic({ canonicalId: "claude-opus-5.5", name: "Claude Opus 5.5" }),
    choices,
  };
  function Harness({
    models: listed,
    onClosed,
    onPick,
  }: {
    models: AIGatewayModel.Type[];
    onClosed?: () => void;
    onPick: (...args: unknown[]) => void;
  }) {
    const [uri, setUri] = useState(listed[0]?.uri);
    const [choice, setChoice] = useState<ModelChoice>();
    return (
      <div className="p-40 pt-80">
        <ModelPicker
          choice={choice}
          models={listed}
          modelURI={uri}
          onChoiceChange={setChoice}
          onChoiceClosed={onClosed}
          onValueChange={(next, picked) => {
            onPick(next, picked);
            setUri(next);
            setChoice(picked?.choice);
          }}
          selectedModel={listed.find((model) => model.uri === uri)}
        />
      </div>
    );
  }
  const trigger = () => page.getByRole("combobox", { name: "Model" });
  const words = () => page.getByRole("button", { name: /^Effort and speed/ });
  const levels = (name: string) =>
    page.getByRole("button", { name: `Change effort and speed for ${name}` });

  it("are first made on the model's row, without picking the model again", async () => {
    const onPick = vi.fn();
    await renderInBrowser(<Harness models={[thinks]} onPick={onPick} />);
    await expect.element(words()).not.toBeInTheDocument();
    await userEvent.click(trigger());
    await userEvent.click(levels("Claude Sonnet 5.5"));
    expect(await ariaSnapshot("[role=menu]")).toMatchInlineSnapshot(`
      "- menu "Change effort and speed for Claude Sonnet 5.5":
        - menuitemcheckbox "Default (Medium)" [checked]
        - separator
        - menuitemcheckbox "Medium"
        - menuitemcheckbox "High"
        - separator
        - menuitemcheckbox "Fast Usage credits are off" [disabled]"
    `);
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "High" }));
    // A level closes the menu and the picker together.
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(trigger()).toHaveAttribute("aria-expanded", "false");
    await expect.element(words()).toHaveTextContent("High");
    expect(onPick).not.toHaveBeenCalled();
  });

  it.each(["Default (Medium)", "Medium"])(
    "are changed from the words in the button, which go on %s",
    async (level) => {
      const onClosed = vi.fn();
      await renderInBrowser(
        <Harness models={[thinks]} onClosed={onClosed} onPick={vi.fn()} />,
      );
      await userEvent.click(trigger());
      await userEvent.click(levels("Claude Sonnet 5.5"));
      await userEvent.click(
        page.getByRole("menuitemcheckbox", { name: "High" }),
      );
      await expect.element(words()).toHaveTextContent("High");
      await userEvent.click(words());
      await userEvent.click(
        page.getByRole("menuitemcheckbox", { name: level, exact: true }),
      );
      // The menu stays up for Fast, and the words it hangs from with it.
      await expect
        .element(
          page.getByRole("menuitemcheckbox", { name: level, exact: true }),
        )
        .toBeChecked();
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
      // A menu still up hides the button from a query by role.
      await expect
        .element(
          page.getByRole("button", {
            includeHidden: true,
            name: /^Effort and speed/,
          }),
        )
        .not.toBeInTheDocument();
      expect(onClosed).toHaveBeenCalledOnce();
    },
  );

  it("pick another model at a level from its row", async () => {
    const onPick = vi.fn();
    await renderInBrowser(<Harness models={[thinks, opus]} onPick={onPick} />);
    await userEvent.click(trigger());
    // Only the chosen row shows its levels until another is highlighted.
    await expect.element(levels("Claude Opus 5.5")).not.toBeInTheDocument();
    await userEvent.hover(
      page.getByRole("option", { name: /Claude Opus 5\.5/ }),
    );
    await userEvent.click(levels("Claude Opus 5.5"));
    // Another model's levels start on Default, whatever the chosen one has.
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Default (Medium)" }))
      .toBeChecked();
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "High" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(opus.uri, {
      choice: {
        effort: "high",
        model: opus.canonicalId,
        provider: opus.params.provider,
      },
    });
    await expect.element(trigger()).toHaveAttribute("aria-expanded", "false");
    await expect.element(trigger()).toMatchTextContent("Claude Opus 5.5");
    await expect.element(words()).toHaveTextContent("High");
  });

  it("open from the search with → on the highlighted row", async () => {
    const onPick = vi.fn();
    await renderInBrowser(<Harness models={[thinks, opus]} onPick={onPick} />);
    await userEvent.click(trigger());
    await userEvent.keyboard("opus");
    // With the caret inside the search, → moves the caret.
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(page.getByRole("menu"))
      .toHaveAccessibleName("Change effort and speed for Claude Opus 5.5");
    // ← backs out to the search, which keeps the keys.
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("combobox", { name: "Search models" }))
      .toHaveFocus();
    // The menu opens on its first level, Default.
    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Default (Medium)" }))
      .toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Medium" }))
      .toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "High" }))
      .toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledExactlyOnceWith(opus.uri, {
      choice: {
        effort: "high",
        model: opus.canonicalId,
        provider: opus.params.provider,
      },
    });
  });
});
