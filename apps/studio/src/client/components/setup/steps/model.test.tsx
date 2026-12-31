import { renderWithProviders } from "@/tests/render";
import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema, OUR_MODELS } from "@instrument-org/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type LastConnection } from "../last-connection";
import { MainModelList, useMainModelChoice } from "./model";

function model(canonicalId: string, name: string, configId = "openrouter") {
  const params = {
    provider: "openrouter" as const,
    providerConfigId: AIProviderConfigIdSchema.parse(configId),
  };
  return AIGatewayModel.Schema.parse({
    author: "openai",
    canonicalId,
    features: [],
    name,
    params,
    providerId: `openai/${canonicalId}`,
    providerName: configId === "openrouter" ? "OpenRouter" : "Other key",
    tags: [],
    uri: AIGatewayModelURI.fromModel({
      author: "openai",
      canonicalId: AIGatewayModel.CanonicalIdSchema.parse(canonicalId),
      params,
    }),
  });
}

const models = [model("first", "First"), model("second", "Second")];
/** A model another key serves, outside the connection the choice is for. */
const elsewhere = model("elsewhere", "Elsewhere", "other");

const autoParams = {
  provider: OUR_MODELS.providerType,
  providerConfigId: AIProviderConfigIdSchema.parse(OUR_MODELS.providerType),
};
/** Instrument's Auto, listed for any account signed in, whatever it can run. */
const auto = AIGatewayModel.Schema.parse({
  author: OUR_MODELS.author,
  canonicalId: "auto",
  features: [],
  name: "Auto",
  params: autoParams,
  providerId: OUR_MODELS.text.id,
  providerName: "Instrument",
  tags: ["default", "recommended"],
  uri: AIGatewayModelURI.fromModel({
    author: OUR_MODELS.author,
    canonicalId: AIGatewayModel.CanonicalIdSchema.parse("auto"),
    params: autoParams,
  }),
});

const state = vi.hoisted(() => ({
  /** The state the platform gives the account signed in, or "unread" when it can't be read. */
  account: undefined as string | undefined,
  /** What the next status read waits on, when it is held. */
  accountHeld: undefined as Promise<void> | undefined,
  defaultURI: undefined as string | undefined,
  /** Each save of the default as it was asked for. */
  inputs: [] as object[],
  /** The names each render offered once the choice had loaded. */
  offered: [] as string[][],
  saved: [] as string[],
}));

// The default is a live read: saving one answers the next read with it, as
// the preferences store does once Continue writes it.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: {
          experimental_liveOptions: () => ({
            queryFn: () => state.account !== undefined,
            queryKey: ["hasToken"],
          }),
        },
      },
    },
    billing: {
      status: {
        queryOptions: (options: object) => ({
          ...options,
          queryFn: async () => {
            await state.accountHeld;
            if (state.account === "unread") {
              throw new Error("offline");
            }
            return { account: { state: state.account } };
          },
          queryKey: ["billing"],
        }),
      },
    },
    utils: {
      events: {
        windowFocusChanged: {
          experimental_liveOptions: () => ({
            queryFn: () => null,
            queryKey: ["focus"],
          }),
        },
      },
    },
    workspace: {
      models: {
        setDefaultModelURI: {
          mutationOptions: () => ({
            mutationFn: (input: { modelURI: string }) => {
              const { modelURI } = input;
              state.inputs.push(input);
              state.defaultURI = modelURI;
              state.saved.push(modelURI);
              return Promise.resolve();
            },
          }),
        },
        live: {
          storedDefaultModelURI: {
            experimental_liveOptions: () => ({
              queryFn: () => state.defaultURI ?? null,
              queryKey: ["default"],
            }),
          },
          list: {
            experimental_liveOptions: () => ({
              queryFn: () => ({
                models: [
                  ...(state.account === undefined ? [] : [auto]),
                  ...models,
                  elsewhere,
                ],
              }),
              queryKey: ["models"],
            }),
          },
        },
      },
    },
  }),
}));

const openRouter = {
  kind: "key" as const,
  providerConfigId: AIProviderConfigIdSchema.parse("openrouter"),
};

function Choice({
  connection = openRouter,
  startsOnNew,
}: {
  connection?: LastConnection | "none";
  startsOnNew?: boolean;
}) {
  const choice = useMainModelChoice(
    connection === "none" ? undefined : connection,
    { startsOnNew },
  );
  useEffect(() => {
    if (!choice.isLoading) {
      state.offered.push(choice.models.map((each) => each.name));
    }
  });
  return (
    <>
      <MainModelList choice={choice} />
      <button
        onClick={() => {
          choice.save(() => {});
        }}
        type="button"
      >
        {choice.doneLabel("Continue")}
      </button>
    </>
  );
}

const rows = () =>
  screen
    .getAllByRole("radio")
    .map((radio) => radio.closest("label")?.textContent);

beforeEach(() => {
  state.account = undefined;
  state.accountHeld = undefined;
  state.defaultURI = undefined;
  state.inputs = [];
  state.offered = [];
  state.saved = [];
});

describe("useMainModelChoice", () => {
  it("keeps the order and the recommendation it opened with after Continue saves the pick", async () => {
    state.defaultURI = models[0]?.uri;
    const { queryClient } = renderWithProviders(<Choice />);
    await waitFor(
      () => {
        expect(rows()).toEqual(["FirstRecommended", "Second"]);
      },
      { interval: 1 },
    );

    fireEvent.click(screen.getByText("Second"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(
      () => {
        expect(state.saved).toEqual([models[1]?.uri]);
      },
      { interval: 1 },
    );
    await act(() => queryClient.invalidateQueries({ queryKey: ["default"] }));
    expect(queryClient.getQueryData(["default"])).toBe(models[1]?.uri);
    // Query Cache tells its observers on a timer of its own.
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 20);
        }),
    );

    expect(rows()).toEqual(["FirstRecommended", "Second"]);
    expect(screen.getByRole("radio", { checked: true }).id).toBe(
      `setup-model-${String(models[1]?.uri)}`,
    );
  });

  it("keeps the model another connection serves on top, picked, until another is picked", async () => {
    state.defaultURI = elsewhere.uri;
    renderWithProviders(<Choice />);
    await waitFor(
      () => {
        expect(rows()).toEqual([
          "ElsewhereOther keyCurrent",
          "FirstRecommended",
          "Second",
        ]);
      },
      { interval: 1 },
    );
    expect(screen.getByRole("radio", { checked: true }).id).toBe(
      `setup-model-${elsewhere.uri}`,
    );
    expect(screen.getByText("New from OpenRouter")).toBeTruthy();

    fireEvent.click(screen.getByText("Second"));
    fireEvent.click(screen.getByRole("button", { name: "Switch to Second" }));
    await waitFor(
      () => {
        expect(state.saved).toEqual([models[1]?.uri]);
      },
      { interval: 1 },
    );
  });

  it("saves the default kept as it is, with what was chosen for it", async () => {
    state.defaultURI = elsewhere.uri;
    renderWithProviders(<Choice />);
    await screen.findByText("Elsewhere");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => {
      expect(state.inputs).toEqual([
        { keepsChoice: true, modelURI: elsewhere.uri },
      ]);
    });
  });

  it("starts on the new connection's model, the current one still on top, for a stopped chat", async () => {
    state.defaultURI = elsewhere.uri;
    renderWithProviders(<Choice startsOnNew />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Switch to First" }),
    );
    expect(rows()[0]).toBe("ElsewhereOther keyCurrent");
    await waitFor(
      () => {
        expect(state.saved).toEqual([models[0]?.uri]);
      },
      { interval: 1 },
    );
  });

  const instrument = { kind: "sign-in", provider: "instrument" } as const;
  const others = ["FirstRecommended", "Second", "Elsewhere"];
  const all = ["AutoRecommended", "First", "Second", "Elsewhere"];

  it.each([
    {
      account: "plan-required",
      connection: "none",
      name: "leaves out Instrument's for an account with no plan",
      shown: others,
    },
    {
      account: "plan-required",
      connection: instrument,
      name: "lists the rest after a sign-in that brought no plan",
      shown: others,
    },
    {
      account: "limit-reached",
      connection: "none",
      name: "keeps Instrument's while only a usage window is spent",
      shown: all,
    },
    {
      account: "unread",
      connection: "none",
      name: "keeps Instrument's when the account can't be read",
      shown: all,
    },
  ] as const)("$name", async ({ account, connection, shown }) => {
    state.account = account;
    renderWithProviders(<Choice connection={connection} />);
    await waitFor(
      () => {
        expect(rows()).toEqual(shown);
      },
      { interval: 1 },
    );
  });

  it("waits for a new read rather than leave out Instrument's on a status from before a plan", async () => {
    state.account = "active";
    let answer = () => {};
    state.accountHeld = new Promise((resolve) => {
      answer = resolve;
    });
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      ["billing"],
      { account: { state: "plan-required" } },
      { updatedAt: Date.now() - 1000 },
    );
    renderWithProviders(
      <QueryClientProvider client={queryClient}>
        <Choice connection="none" />
      </QueryClientProvider>,
    );
    await waitFor(
      () => {
        expect(queryClient.getQueryData(["models"])).toBeTruthy();
        expect(queryClient.getQueryData(["default"])).toBe(null);
      },
      { interval: 1 },
    );
    answer();
    await waitFor(
      () => {
        expect(rows()).toEqual(all);
      },
      { interval: 1 },
    );
    expect(state.offered.filter((names) => !names.includes("Auto"))).toEqual(
      [],
    );
  });

  it("follows the default the app moves to the new connection after it opened", async () => {
    state.account = "plan-required";
    state.defaultURI = auto.uri;
    const { queryClient } = renderWithProviders(<Choice />);
    await waitFor(
      () => {
        expect(rows()).toEqual([
          "AutoInstrumentCurrent",
          "FirstRecommended",
          "Second",
        ]);
      },
      { interval: 1 },
    );
    state.defaultURI = models[1]?.uri;
    await act(() => queryClient.invalidateQueries({ queryKey: ["default"] }));
    await waitFor(
      () => {
        expect(rows()).toEqual(["SecondRecommended", "First"]);
      },
      { interval: 1 },
    );
  });
});
