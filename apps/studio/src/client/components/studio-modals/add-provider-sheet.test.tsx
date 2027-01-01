import { renderWithProviders } from "@/tests/render";
import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { ORPCError } from "@orpc/client";
import { fireEvent, screen } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  freeAccountStatus,
  trialEndingStatus,
  trialModeStatus,
} from "@/client/routes/debug/-trial-modes";

import { AddProviderSheet } from "./add-provider-sheet";

const phases = vi.hoisted(() => ({
  chatgpt: "idle",
  claude: "idle",
  grok: "idle",
  instrument: "idle",
}));
const cancel = vi.hoisted(() => vi.fn());
const started = vi.hoisted(() => vi.fn());
/** What a provider's sign-in finishes with, once a test says; unset, it never does. */
const finished = vi.hoisted(
  () => ({}) as Partial<Record<keyof typeof phases, unknown>>,
);

const flow = (provider: keyof typeof phases) => ({
  cancel,
  modelName: undefined,
  outcome: undefined,
  phase: phases[provider],
  reset: vi.fn(),
  start: (input: unknown) => {
    started(provider, input);
    return finished[provider] === undefined
      ? new Promise(() => {})
      : Promise.resolve(finished[provider]);
  },
  waiting: phases[provider] !== "idle",
});

vi.mock("@/client/hooks/use-connect", () => ({
  useChatGPTConnect: () => flow("chatgpt"),
  useClaudeConnect: () => ({ ...flow("claude"), status: undefined }),
  useGrokConnect: () => ({ ...flow("grok"), userCode: undefined }),
  useInstrumentConnect: () => flow("instrument"),
}));
const plans = vi.hoisted(() => ({
  chatgpt: false,
  claude: false,
  grok: false,
}));
vi.mock("@/client/lib/connect-toast", () => ({ showConnectToast: vi.fn() }));
const openPlans = vi.hoisted(() => vi.fn());
vi.mock("@/client/lib/billing-website", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openPlans,
}));
const said = vi.hoisted(() => vi.fn());
vi.mock("@/client/lib/toast", () => ({
  toast: { error: said, success: said, warning: said },
}));
vi.mock("@/client/hooks/use-connected-plans", () => ({
  useConnectedPlans: () => plans,
}));

const live = vi.hoisted(() => (key: string, value: unknown) => ({
  experimental_liveOptions: () => ({
    queryFn: () => Promise.resolve(value),
    queryKey: [key],
  }),
}));
const account = vi.hoisted(() => ({
  hasToken: true,
  offerSnapshot: undefined as unknown,
  readOffer: (): Promise<unknown> => Promise.resolve(null),
  readStatus: (): Promise<unknown> => new Promise(() => {}),
}));
/** The model a connection makes videos with, by its place in the catalog. */
const videoModel = (id: string, providerConfigId = "new") => ({
  id,
  maker: "google",
  name: `Model ${id}`,
  uri: `google/${id}?provider=google&providerConfigId=${providerConfigId}`,
});
/** The keys and servers added already, the Grok accounts signed in, and which of them are disabled. */
const saved = vi.hoisted(() => ({
  configs: [
    { displayName: "Google", id: "k1", type: "google" },
    { displayName: "Mac Studio", id: "k2", type: "openai-compatible" },
  ],
  disabled: [] as string[],
  grok: [] as { email: string; id: string; label: string; state: string }[],
  setEnabled: vi.fn((_: unknown) => Promise.resolve()),
}));
/** What OpenRouter says a key has left, and what its browser connect ends with. */
const openRouter = vi.hoisted(() => ({
  connect: vi.fn(() => Promise.resolve({ id: "or", outcome: "connected" })),
  credits: vi.fn(() => Promise.resolve({ credits: { remaining: 0 } })),
}));
const gateway = vi.hoisted(() => ({
  create: vi.fn(
    (_: unknown): Promise<unknown> => Promise.resolve({ id: "new" }),
  ),
  models: [] as unknown[],
  setDefaultModelURI: vi.fn(() => Promise.resolve({ changed: true })),
  setVideoModelURI: vi.fn(() => Promise.resolve()),
  videoModels: [] as unknown[],
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: {
          experimental_liveOptions: () => ({
            queryFn: () => Promise.resolve(account.hasToken),
            queryKey: ["hasToken"],
          }),
        },
      },
    },
    billing: {
      status: {
        queryOptions: () => ({
          queryFn: () => account.readStatus(),
          queryKey: ["status"],
        }),
      },
      offer: {
        queryOptions: () => ({
          initialData: account.offerSnapshot,
          initialDataUpdatedAt: 0,
          queryFn: () => account.readOffer(),
          queryKey: ["offer"],
        }),
      },
    },
    workspace: {
      grokAccount: {
        live: {
          status: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve({ accounts: saved.grok }),
              queryKey: ["grok"],
            }),
          },
        },
      },
      chatgptAccount: {
        live: {
          status: live("chatgpt", {
            accounts: [
              {
                email: "sam@example.com",
                id: "a1",
                label: "Sam",
                state: "signed-in",
              },
            ],
          }),
        },
      },
      providerConfig: {
        credits: { call: openRouter.credits },
        create: {
          mutationOptions: () => ({ mutationFn: gateway.create }),
        },
        live: {
          disabled: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve(saved.disabled),
              queryKey: ["disabled"],
            }),
          },
          list: live("keys", saved.configs),
        },
        setEnabled: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: saved.setEnabled,
          }),
        },
      },
      models: {
        setDefaultModelURI: {
          mutationOptions: () => ({ mutationFn: gateway.setDefaultModelURI }),
        },
        live: {
          storedDefaultModelURI: live("default", null),
          list: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve({ models: gateway.models }),
              queryKey: ["models"],
            }),
          },
        },
      },
      videoModels: {
        list: {
          call: () =>
            Promise.resolve({
              connections: [
                {
                  firstModelURI: videoModel("a", "k1").uri,
                  id: "k1",
                  type: "google",
                },
                {
                  firstModelURI: videoModel("a").uri,
                  id: "new",
                  type: "google",
                },
              ],
              errors: [],
              models: gateway.videoModels,
            }),
        },
        setModelURI: { call: gateway.setVideoModelURI },
      },
    },
    claudeAccount: { live: { status: live("claude", { kind: "signed-out" }) } },
    providerConfig: {
      connectOpenRouter: {
        mutationOptions: () => ({ mutationFn: openRouter.connect }),
      },
      metadata: {
        list: {
          call: () =>
            Promise.resolve(
              [
                ["anthropic", "Anthropic", {}],
                [
                  "google",
                  "Google",
                  {
                    image: { hasMore: false, names: ["Banana"] },
                    video: { hasMore: false, names: ["Omni", "Omni Lite"] },
                  },
                ],
                ["ollama", "Ollama", {}],
                [
                  "openai",
                  "OpenAI",
                  { image: { hasMore: true, names: ["Flare"] } },
                ],
                ["openai-compatible", "Custom provider", {}],
                ["openrouter", "OpenRouter", {}],
              ].map(([type, name, mediaModels]) => ({
                api: { defaultBaseURL: "https://example.com" },
                canAddManually: true,
                description: `${String(name)} models`,
                mediaModels,
                name,
                quirks: { supportsMultipartToolResults: false },
                requiresAPIKey: type !== "ollama",
                tags: [],
                type,
                url: "https://example.com",
              })),
            ),
        },
      },
    },
  }),
}));

const sheet = (
  <AddProviderSheet onComplete={vi.fn()} onInstrumentSignedIn={vi.fn()} />
);

/** A row that opens a provider's own page. */
const row = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name}`) });
const listed = () =>
  screen.getAllByRole("region").map((section) => ({
    [section.getAttribute("aria-label") ?? ""]: [
      ...section.querySelectorAll(".truncate.font-medium"),
    ].map((name) => name.textContent),
  }));

describe("AddProviderSheet", () => {
  it("shows a connected subscription's account in its row, with Add account", async () => {
    plans.chatgpt = true;
    phases.chatgpt = "idle";
    renderWithProviders(sheet);
    const chatgpt = await screen.findByText("Sam");
    expect(chatgpt.closest('[data-connect-row="chatgpt"]')).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "Add account" })).toHaveLength(
      1,
    );
    expect(
      document.querySelector('[data-connect-row="claude"] button')?.textContent,
    ).toBe("Sign in");
    expect(row("Google").textContent).toContain("Added");
    expect(row("Anthropic").textContent).not.toContain("Added");
    expect(row("Another server").textContent).toContain("Mac Studio added");
    plans.chatgpt = false;
  });

  describe("adding an account beside a connected one", () => {
    const solOn = (accountId: string) => {
      const params = {
        provider: "chatgpt-account" as const,
        providerConfigId: AIProviderConfigIdSchema.parse(accountId),
      };
      const canonicalId = AIGatewayModel.CanonicalIdSchema.parse("gpt-6.1-sol");
      return AIGatewayModel.Schema.parse({
        author: "openai",
        canonicalId,
        features: [],
        name: `Sol on ${accountId}`,
        params,
        providerId: "gpt-6.1-sol",
        providerName: accountId,
        tags: [],
        uri: AIGatewayModelURI.fromModel({
          author: "openai",
          canonicalId,
          params,
        }),
      });
    };
    beforeEach(() => {
      plans.chatgpt = true;
      phases.chatgpt = "idle";
      started.mockClear();
      gateway.models = [solOn("a1"), solOn("a2")];
    });
    afterEach(() => {
      plans.chatgpt = false;
      gateway.models = [];
      delete finished.chatgpt;
    });
    const addAccount = async () => {
      renderWithProviders(sheet);
      fireEvent.click(
        await screen.findByRole("button", { name: "Add account" }),
      );
    };

    it("goes on to the new account's models alone", async () => {
      finished.chatgpt = { accountId: "a2", outcome: { kind: "ready" } };
      await addAccount();
      expect((await screen.findAllByRole("radio")).map(({ id }) => id)).toEqual(
        [expect.stringContaining("providerConfigId=a2")],
      );
      expect(started.mock.calls).toEqual([
        ["chatgpt", expect.objectContaining({ another: true })],
      ]);
    });

    it("checks the new account again on Try again, once it is out of usage", async () => {
      finished.chatgpt = { accountId: "a2", outcome: { kind: "out-of-usage" } };
      await addAccount();
      fireEvent.click(
        await screen.findByRole("button", { name: /^Try ChatGPT again/ }),
      );
      expect(started).toHaveBeenLastCalledWith("chatgpt", {
        accountId: "a2",
        asksDefaultModel: true,
      });
    });

    it("signs in to another again after one that didn't finish", async () => {
      finished.chatgpt = { outcome: { kind: "failed", message: "offline" } };
      await addAccount();
      fireEvent.click(
        await screen.findByRole("button", { name: /^Try ChatGPT again/ }),
      );
      expect(started).toHaveBeenLastCalledWith("chatgpt", {
        another: true,
        asksDefaultModel: true,
      });
    });
  });

  it("has Back only for what opened it", async () => {
    const { unmount } = renderWithProviders(sheet);
    await screen.findByText("Anthropic");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    unmount();
    const onBack = vi.fn();
    renderWithProviders(
      <AddProviderSheet
        onBack={onBack}
        onComplete={vi.fn()}
        onInstrumentSignedIn={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("lists the providers while nothing is being checked", () => {
    phases.chatgpt = "signing-in";
    renderWithProviders(sheet);
    expect(screen.getByText("Add an AI provider")).toBeTruthy();
  });

  it("waits on a page of its own once back from the browser", () => {
    phases.chatgpt = "checking";
    renderWithProviders(sheet);
    expect(screen.getByText("You’re signed in to ChatGPT")).toBeTruthy();
    expect(screen.queryByText("Add an AI provider")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  describe("signed out", () => {
    const connectRow = (provider: string) =>
      document.querySelector(`[data-connect-row="${provider}"]`);

    beforeEach(() => {
      account.hasToken = false;
      account.offerSnapshot = {
        plans: [],
        trial: { cardRequired: false, days: 7 },
      };
      phases.chatgpt = "idle";
    });
    afterEach(() => {
      account.hasToken = true;
      account.offerSnapshot = undefined;
      account.readOffer = () => Promise.resolve(null);
    });

    it("shows every provider and the snapshot's trial while the offer is unanswered", async () => {
      account.readOffer = () => new Promise(() => {});
      renderWithProviders(sheet);
      expect(await screen.findByText("Try Instrument free")).toBeTruthy();
      for (const provider of ["chatgpt", "claude", "grok"]) {
        expect(connectRow(provider)).not.toBeNull();
      }
      expect(
        screen.getByText(
          "Sign in with Google for 7 days free. No card needed.",
        ),
      ).toBeTruthy();
      const signIn = connectRow("instrument")?.querySelector("button");
      expect(signIn?.textContent).toBe("Continue");
      expect(signIn?.disabled).toBe(false);
    });

    it("takes the server's copy when it differs from the snapshot's", async () => {
      account.readOffer = () => Promise.resolve({ plans: [], trial: null });
      renderWithProviders(sheet);
      expect(
        await screen.findByText("Sign in with Google and choose a plan."),
      ).toBeTruthy();
      expect(screen.queryByText("Try Instrument free")).toBeNull();
    });

    it("keeps the snapshot's copy when the offer can't be read", async () => {
      account.readOffer = () => Promise.reject(new Error("refused"));
      renderWithProviders(sheet);
      expect(await screen.findByText("Try Instrument free")).toBeTruthy();
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      expect(screen.getByText("Try Instrument free")).toBeTruthy();
    });
  });

  describe("signed in with no plan", () => {
    const signedIn = (makes?: "image" | "video") => (
      <AddProviderSheet
        makes={makes}
        onComplete={vi.fn()}
        onInstrumentSignedIn={vi.fn()}
      />
    );
    const instrumentRow = () =>
      document.querySelector('[data-connect-row="instrument"]');
    const noPlan = trialModeStatus("paused");

    beforeEach(() => {
      account.readStatus = () => Promise.resolve(noPlan);
    });
    afterEach(() => {
      account.readStatus = () => new Promise(() => {});
      openPlans.mockClear();
    });

    it("offers the step the account needs, for chats and images", async () => {
      const { unmount } = renderWithProviders(signedIn());
      expect(
        await screen.findByText("Choose a plan to use Instrument’s AI models."),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Choose a plan" }));
      expect(openPlans).toHaveBeenCalledTimes(1);
      unmount();

      renderWithProviders(signedIn("image"));
      expect(
        await screen.findByRole("button", { name: "Choose a plan" }),
      ).toBeTruthy();
    });

    it("offers nothing for videos, for images it makes already, or once models work", async () => {
      const video = renderWithProviders(signedIn("video"));
      await screen.findByText("Omni and Omni Lite");
      await vi.waitFor(() => {
        expect(video.queryClient.getQueryData(["status"])).toBeTruthy();
      });
      expect(instrumentRow()).toBeNull();
      video.unmount();

      account.readStatus = () => Promise.resolve(freeAccountStatus("paused"));
      const image = renderWithProviders(signedIn("image"));
      await screen.findByText("Flare and more");
      await vi.waitFor(() => {
        expect(image.queryClient.getQueryData(["status"])).toBeTruthy();
      });
      expect(instrumentRow()).toBeNull();
      image.unmount();

      account.readStatus = () => Promise.resolve(trialEndingStatus());
      const chat = renderWithProviders(signedIn());
      await screen.findByText("Anthropic");
      await vi.waitFor(() => {
        expect(chat.queryClient.getQueryData(["status"])).toBeTruthy();
      });
      expect(instrumentRow()).toBeNull();
    });
  });

  it("finds providers by name or by what they offer", async () => {
    renderWithProviders(sheet);
    const search = await screen.findByRole("textbox", {
      name: "Search providers",
    });
    await screen.findByText("Anthropic");
    fireEvent.change(search, { target: { value: "models ANTH" } });
    expect(listed()).toEqual([{ "API keys": ["Anthropic"] }]);
    fireEvent.change(search, { target: { value: "mac studio" } });
    expect(listed()).toEqual([{ "Local models": ["Another server"] }]);
    fireEvent.change(search, { target: { value: "nothing like it" } });
    expect(screen.queryAllByRole("region")).toEqual([]);
    expect(screen.getByText("No results for “nothing like it”")).toBeTruthy();
  });

  it("asks for a name when the provider is added already", async () => {
    renderWithProviders(sheet);
    fireEvent.click(await screen.findByRole("button", { name: /^Anthropic/ }));
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(row("Google"));
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  });

  it.each([
    { button: "Done", name: "the one made the default" },
    { button: "Skip", name: "none" },
  ])("ends on the model picked for chats: $name", async ({ button }) => {
    const params = {
      provider: "google" as const,
      providerConfigId: AIProviderConfigIdSchema.parse("new"),
    };
    const canonicalId = AIGatewayModel.CanonicalIdSchema.parse("omni");
    const uri = AIGatewayModelURI.fromModel({
      author: "google",
      canonicalId,
      params,
    });
    gateway.models = [
      AIGatewayModel.Schema.parse({
        author: "google",
        canonicalId,
        features: [],
        name: "Omni",
        params,
        providerId: "omni",
        providerName: "Google",
        tags: [],
        uri,
      }),
    ];
    onTestFinished(() => {
      gateway.models = [];
    });
    const onComplete = vi.fn();
    renderWithProviders(
      <AddProviderSheet
        onComplete={onComplete}
        onInstrumentSignedIn={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Google/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "API key" }), {
      target: { value: "test-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByRole("radio");
    fireEvent.click(screen.getByRole("button", { name: button }));

    await vi.waitFor(() => {
      expect(onComplete.mock.calls).toEqual([button === "Done" ? [uri] : []]);
    });
  });

  describe("OpenRouter", () => {
    const NO_CREDITS = "Your OpenRouter account has no credits";
    const openPage = async () => {
      renderWithProviders(sheet);
      fireEvent.click(
        await screen.findByRole("button", { name: /^OpenRouter/ }),
      );
    };

    it("says a pasted key's account has no credits, and goes on once it has or anyway", async () => {
      await openPage();
      fireEvent.click(
        screen.getByRole("button", { name: "Paste a key instead" }),
      );
      fireEvent.change(screen.getByRole("textbox", { name: "API key" }), {
        target: { value: "test-key" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(await screen.findByText(NO_CREDITS)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /^I’ve added/ }));
      expect(
        await screen.findByText(/^OpenRouter still shows no credits/),
      ).toBeTruthy();
      expect(screen.getByText(NO_CREDITS)).toBeTruthy();

      openRouter.credits.mockResolvedValueOnce({ credits: { remaining: 5 } });
      fireEvent.click(screen.getByRole("button", { name: /^I’ve added/ }));
      expect(await screen.findByText("Choose a default model")).toBeTruthy();
    });

    it("goes on anyway from an account the browser connected", async () => {
      await openPage();
      fireEvent.click(
        screen.getByRole("button", { name: "Connect OpenRouter" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Continue anyway" }),
      );
      expect(await screen.findByText("Choose a default model")).toBeTruthy();
    });

    it("isn't stopped by credits that can't be read", async () => {
      openRouter.credits.mockRejectedValueOnce(new Error("offline"));
      await openPage();
      fireEvent.click(
        screen.getByRole("button", { name: "Connect OpenRouter" }),
      );
      expect(await screen.findByText("Choose a default model")).toBeTruthy();
      expect(screen.queryByText(NO_CREDITS)).toBeNull();
    });
  });

  describe("disabled in Settings", () => {
    afterEach(() => {
      saved.disabled = [];
      saved.grok = [];
      saved.setEnabled.mockClear();
      gateway.setVideoModelURI.mockClear();
      gateway.videoModels = [];
      plans.grok = false;
      said.mockClear();
    });

    it("enables a key on its row and goes on as adding it does", async () => {
      saved.disabled = ["k1"];
      gateway.videoModels = [videoModel("a", "k1"), videoModel("b", "k1")];
      renderWithProviders(
        <AddProviderSheet
          makes="video"
          onComplete={vi.fn()}
          onInstrumentSignedIn={vi.fn()}
        />,
      );
      const enable = await screen.findByRole("button", {
        name: "Enable Google",
      });
      expect(screen.getByText("Disabled")).toBeTruthy();
      expect(screen.queryByText("Added")).toBeNull();
      fireEvent.click(enable);
      expect(await screen.findByText("Choose a video model")).toBeTruthy();
      expect(saved.setEnabled.mock.calls[0]?.[0]).toEqual({
        enabled: true,
        id: "k1",
      });
    });

    it("counts a provider as disabled only when every one of its keys is", async () => {
      saved.disabled = ["k1"];
      saved.configs.push({ displayName: "Work", id: "k3", type: "google" });
      onTestFinished(() => {
        saved.configs.pop();
      });
      renderWithProviders(sheet);
      expect((await screen.findByText("Added")).closest("button")).toBe(
        row("Google"),
      );
      expect(screen.queryByText("Disabled")).toBeNull();
    });

    it("gives a disabled server a row of its own beside adding another", async () => {
      saved.disabled = ["k2"];
      renderWithProviders(sheet);
      expect(
        await screen.findByRole("button", { name: "Enable Mac Studio" }),
      ).toBeTruthy();
      expect(row("Another server").textContent).not.toContain("Mac Studio");
    });

    it("enables a subscription whose accounts are all disabled", async () => {
      plans.grok = true;
      saved.grok = ["a@example.com", "b@example.com"].map((email, index) => ({
        email,
        id: `g${index}`,
        label: email,
        state: "signed-in",
      }));
      saved.disabled = ["g0"];
      const { unmount } = renderWithProviders(sheet);
      expect(await screen.findByText("b@example.com")).toBeTruthy();
      unmount();

      saved.disabled = ["g0", "g1"];
      const onComplete = vi.fn();
      renderWithProviders(
        <AddProviderSheet
          makes="video"
          onComplete={onComplete}
          onInstrumentSignedIn={vi.fn()}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Enable Grok" }),
      );
      await vi.waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
      expect(saved.setEnabled.mock.calls[0]?.[0]).toEqual({
        enabled: true,
        id: "g0",
      });
      expect(said).toHaveBeenCalledWith("Grok enabled", expect.anything());
    });
  });

  describe("for the image or video model", () => {
    const mediaSheet = (makes: "image" | "video", onComplete = vi.fn()) => (
      <AddProviderSheet
        makes={makes}
        onComplete={onComplete}
        onInstrumentSignedIn={vi.fn()}
      />
    );

    afterEach(() => {
      finished.grok = undefined;
      gateway.create.mockReset().mockResolvedValue({ id: "new" });
      gateway.setVideoModelURI.mockClear();
      gateway.videoModels = [];
      said.mockClear();
    });

    it("lists what makes images, with the trial while signed out", async () => {
      phases.chatgpt = "idle";
      account.hasToken = false;
      account.offerSnapshot = {
        plans: [],
        trial: { cardRequired: false, days: 7 },
      };
      onTestFinished(() => {
        account.hasToken = true;
        account.offerSnapshot = undefined;
      });
      renderWithProviders(mediaSheet("image"));
      expect(await screen.findByText("Flare and more")).toBeTruthy();
      expect(listed()).toEqual([
        { Subscriptions: ["Try Instrument free", "Grok"] },
        { "API keys": ["OpenAI", "Google"] },
      ]);
    });

    it("lists what makes videos, naming nothing that doesn't", async () => {
      account.hasToken = false;
      onTestFinished(() => {
        account.hasToken = true;
      });
      const { container } = renderWithProviders(mediaSheet("video"));
      expect(await screen.findByText("Omni and Omni Lite")).toBeTruthy();
      expect(listed()).toEqual([
        { Subscriptions: ["Grok"] },
        { "API keys": ["Google"] },
      ]);
      expect(container.textContent).not.toContain("Mac Studio");
    });

    const addGoogleKey = async (onComplete = vi.fn()) => {
      renderWithProviders(mediaSheet("video", onComplete));
      fireEvent.click(await screen.findByRole("button", { name: /^Google/ }));
      fireEvent.change(screen.getByRole("textbox", { name: "API key" }), {
        target: { value: "test-key" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      return onComplete;
    };

    it("ends a key with several models on choosing one of its own", async () => {
      gateway.videoModels = [
        videoModel("z", "k1"),
        videoModel("b"),
        videoModel("a"),
      ];
      const onComplete = await addGoogleKey();
      expect(await screen.findByText("Choose a video model")).toBeTruthy();
      // The app's own pick first, and none of the other key's.
      const radios = screen.getAllByRole("radio");
      expect(radios.map((radio) => radio.id)).toEqual([
        `media-model-${videoModel("a").uri}`,
        `media-model-${videoModel("b").uri}`,
      ]);
      expect(radios[0]?.getAttribute("aria-checked")).toBe("true");
      expect(onComplete).not.toHaveBeenCalled();

      fireEvent.click(radios[1] as HTMLElement);
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await vi.waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
      expect(gateway.setVideoModelURI).toHaveBeenCalledExactlyOnceWith({
        modelURI: videoModel("b").uri,
      });
    });

    it("leaves the setting alone on Skip", async () => {
      gateway.videoModels = [videoModel("a"), videoModel("b")];
      const onComplete = await addGoogleKey();
      fireEvent.click(await screen.findByRole("button", { name: "Skip" }));
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(gateway.setVideoModelURI).not.toHaveBeenCalled();
    });

    it("ends a key with one model on a toast that names it", async () => {
      gateway.videoModels = [videoModel("a")];
      const onComplete = await addGoogleKey();
      await vi.waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
      expect(gateway.setVideoModelURI).toHaveBeenCalledExactlyOnceWith({
        modelURI: videoModel("a").uri,
      });
      expect(said).toHaveBeenCalledExactlyOnceWith(
        "Google key added",
        expect.objectContaining({
          description: "Model a is your video model.",
        }),
      );
    });

    it("says under the field why a key was refused, and adds it anyway", async () => {
      gateway.videoModels = [videoModel("a")];
      gateway.create.mockRejectedValueOnce(
        new ORPCError("VERIFICATION_FAILED", {
          defined: true,
          message: "Google didn’t accept this key.",
        }),
      );
      const onComplete = await addGoogleKey();
      expect(
        await screen.findByText("Google didn’t accept this key."),
      ).toBeTruthy();
      expect(onComplete).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Add anyway" }));
      await vi.waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
      expect(
        gateway.create.mock.calls.map(
          ([input]) => (input as { skipValidation: boolean }).skipValidation,
        ),
      ).toEqual([false, true]);
    });

    it("finishes once Grok connects, with no main model step", async () => {
      phases.chatgpt = "idle";
      finished.grok = { outcome: { kind: "ready" } };
      const onComplete = vi.fn();
      renderWithProviders(mediaSheet("video", onComplete));
      fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
      await vi.waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
    });
  });
});

it("goes on to the default model from a subscription out of usage", async () => {
  onTestFinished(() => {
    delete finished.claude;
  });
  finished.claude = { outcome: { kind: "out-of-usage" } };
  renderWithProviders(sheet);
  await screen.findByText("Claude");
  const claude = document.querySelector('[data-connect-row="claude"]');
  fireEvent.click(claude?.querySelector("button") ?? document.body);
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  expect(
    await screen.findByRole("heading", { name: "Choose a default model" }),
  ).toBeDefined();
});
