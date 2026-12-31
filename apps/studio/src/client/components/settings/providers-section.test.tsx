import type { ModelPicker } from "@/client/components/model-picker";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat } from "@/client/components/window/chats";
import { renderWithProviders } from "@/tests/render";
import {
  type AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/client";
import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { type ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const { answers, saved, toastError } = vi.hoisted(() => ({
  answers: new Map<string, (input: unknown) => unknown>(),
  saved: [] as unknown[],
  toastError: vi.fn(),
}));

vi.mock("@/client/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/toast")>()),
  toast: { error: toastError },
}));

vi.mock("@/client/hooks/use-is-workspace-up", () => ({
  useIsWorkspaceUp: () => true,
}));

vi.mock("@/client/rpc/client", async () => {
  const answer = (route: string, input: unknown) => answers.get(route)?.(input);
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
      {},
      { call: answer, mutate: answer, query: answer },
    ),
  };
});

const connection = (provider: string) => `${provider}-1`;
const uri = (author: string, model: string, provider: string) =>
  AIGatewayModelURI.Schema.parse(
    `${author}/${model}?provider=${provider}&providerConfigId=${connection(provider)}`,
  );
const SOL = uri("openai", "gpt-6.1-sol", "chatgpt-account");
const LUNA = uri("openai", "gpt-6-luna", "chatgpt-account");
const SONNET = uri("anthropic", "claude-sonnet-5.6", "claude-account");
const HIGH = ModelChoiceSchema.parse({
  effort: "high",
  model: "gpt-6.1-sol",
  provider: "chatgpt-account",
});
const NAMES = new Map([
  [SOL, "GPT-6.1 Sol"],
  [LUNA, "GPT-6 Luna"],
  [SONNET, "Claude Sonnet 5.6"],
]);

// The picker is its own to test: here, a button for each model.
vi.mock("@/client/components/model-picker", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/components/model-picker")
  >()),
  ModelPicker: ({
    accountLabel,
    models,
    modelURI,
    onChoiceChange,
    onOpenChange,
    onValueChange,
    open,
  }: ComponentProps<typeof ModelPicker>) => (
    <div aria-label="Picker" data-account={accountLabel} role="group">
      <button
        aria-expanded={open}
        onClick={() => {
          onOpenChange?.(true);
        }}
        type="button"
      >
        Open
      </button>
      <output>{models?.find((model) => model.uri === modelURI)?.name}</output>
      {models?.map((model) => (
        <button
          key={model.uri}
          onClick={() => {
            onValueChange(model.uri);
          }}
          type="button"
        >
          {model.name}
        </button>
      ))}
      <button
        onClick={() => {
          onChoiceChange?.(HIGH);
        }}
        type="button"
      >
        High
      </button>
    </div>
  ),
}));

const { ProvidersSection } = await import("./providers-section");

/** The model list, with a connection per provider. */
function modelList() {
  const models = [...NAMES].map(([each, name]) => {
    const parsed = AIGatewayModelURI.parse(each);
    if (!parsed.ok) {
      throw new Error(`no model in ${each}`);
    }
    const { canonicalId, params } = parsed.value;
    // `as`: only what the row reads.
    return {
      canonicalId,
      name,
      params,
      providerName: params.provider,
      tags: [],
      uri: each,
    } as unknown as AIGatewayModel.Type;
  });
  return {
    connections: ["chatgpt-account", "claude-account"].map((type) => ({
      id: connection(type),
      type,
    })),
    errors: [],
    models,
    routes: {},
  };
}

/**
 * Settings › AI providers with Sol the default (or what it `shows`), and these scheduled chats,
 * each on its model, chosen here but for those `chosenElsewhere`.
 */
async function settingsWith(
  chats: Record<string, string>,
  {
    chosenElsewhere = [],
    shows = "GPT-6.1 Sol",
  }: { chosenElsewhere?: string[]; shows?: string } = {},
) {
  answers.set("workspace.chats.scheduledModels", () =>
    Object.entries(chats).map(([id, modelURI]) => ({
      id,
      isChosenHere: !chosenElsewhere.includes(id),
      modelURI,
    })),
  );
  const { queryClient } = renderWithProviders(<ProvidersSection />);
  // `as`: only what is read of a chat.
  queryClient.setQueryData(
    chatListOptions().queryKey,
    Object.keys(chats).map((title) => ({
      id: title,
      schedule: {
        paused: false,
        rule: {
          recurrenceRules: [{ frequency: "daily" }],
          start: "2026-12-01T08:00:00",
          timeZone: "UTC",
        },
      },
      title,
    })) as unknown as Chat[],
  );
  const picker = within(screen.getByRole("group", { name: "Picker" }));
  await waitFor(() => {
    expect(picker.getByRole("status").textContent).toBe(shows);
  });
  return {
    pick: (name: string) => {
      fireEvent.click(picker.getByRole("button", { name }));
    },
  };
}

beforeEach(() => {
  saved.length = 0;
  toastError.mockClear();
  answers.clear();
  answers.set("workspace.models.live.list", modelList);
  answers.set("workspace.models.live.defaultModelURI", () => SOL);
  answers.set("workspace.models.setDefaultModelURI", (input) => {
    saved.push(["default", input]);
    return { changed: true };
  });
  answers.set("workspace.chats.setModel", (input) => {
    saved.push(["chat", input]);
    return null;
  });
});

it("asks about scheduled chats on another model, and Change saves the default and then the checked ones", async () => {
  const { pick } = await settingsWith({ Flour: SOL, Rye: LUNA, Sales: SONNET });
  pick("Claude Sonnet 5.6");
  const dialog = within(
    await screen.findByRole("alertdialog", {
      name: "Change your default model?",
    }),
  );
  // Sales is on it already.
  expect(
    dialog
      .getAllByRole("checkbox")
      .map((box) => box.getAttribute("aria-label")),
  ).toEqual(["Flour", "Rye"]);
  expect(saved).toEqual([]);

  fireEvent.click(dialog.getByRole("checkbox", { name: "Rye" }));
  fireEvent.click(dialog.getByRole("button", { name: "Change" }));
  await waitFor(() => {
    expect(saved).toEqual([
      ["default", { choice: undefined, modelURI: SONNET }],
      ["chat", { id: "Flour", modelChoice: null, modelURI: SONNET }],
    ]);
  });
});

it("keeps an unchecked chat that follows the default on the model shown, before the default changes", async () => {
  const { pick } = await settingsWith(
    { Flour: SOL, Rye: SOL, Sales: LUNA },
    { chosenElsewhere: ["Flour", "Rye"] },
  );
  pick("Claude Sonnet 5.6");
  for (const name of ["Rye", "Sales"]) {
    fireEvent.click(await screen.findByRole("checkbox", { name }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  await waitFor(() => {
    expect(saved).toEqual([
      ["chat", { id: "Rye", modelURI: SOL }],
      ["default", { choice: undefined, modelURI: SONNET }],
      ["chat", { id: "Flour", modelChoice: null, modelURI: SONNET }],
    ]);
  });
});

it("changes nothing, and says so, where an unchecked chat can't be kept on its model", async () => {
  answers.set("workspace.chats.setModel", () => {
    throw new Error("disk full");
  });
  const { pick } = await settingsWith(
    { Flour: SOL, Rye: SOL },
    { chosenElsewhere: ["Rye"] },
  );
  pick("Claude Sonnet 5.6");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Rye" }));
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  await waitFor(() => {
    expect(toastError).toHaveBeenCalledWith(
      "Couldn’t change the default model",
      expect.objectContaining({ line: { text: "Rye" } }),
    );
  });
  expect(saved).toEqual([]);
});

it.each([
  ["the model shown", "GPT-6.1 Sol", undefined],
  ["its effort alone", "High", HIGH],
])(
  "saves %s as a pick, since it may only stand in for the default",
  async (_name, button, choice) => {
    const { pick } = await settingsWith({});
    pick(button);
    await waitFor(() => {
      expect(saved).toEqual([["default", { choice, modelURI: SOL }]]);
    });
  },
);

it("closes the picker for the question, which an account chosen in it would leave up", async () => {
  await settingsWith({ Flour: SOL });
  const open = screen.getByRole("button", { name: "Open" });
  fireEvent.click(open);
  expect(open.getAttribute("aria-expanded")).toBe("true");
  // As the picker says one, without closing.
  fireEvent.click(screen.getByRole("button", { name: "Claude Sonnet 5.6" }));
  await screen.findByRole("alertdialog");
  expect(open.getAttribute("aria-expanded")).toBe("false");
});

it("saves nothing on Cancel", async () => {
  const { pick } = await settingsWith({ Flour: SOL });
  pick("Claude Sonnet 5.6");
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("GPT-6.1 Sol");
  expect(saved).toEqual([]);
});

it("leaves the chats on their models where the default was not saved", async () => {
  answers.set("workspace.models.setDefaultModelURI", () => {
    saved.push("refused");
    throw new Error("disk full");
  });
  const { pick } = await settingsWith({ Flour: SOL });
  pick("Claude Sonnet 5.6");
  fireEvent.click(await screen.findByRole("button", { name: "Change" }));
  await waitFor(() => {
    expect(saved).toEqual(["refused"]);
  });
  // A turn for a chat's save that should not come.
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  expect(saved).toEqual(["refused"]);
});

it("asks nothing where every scheduled chat is on the model picked", async () => {
  const { pick } = await settingsWith({ Sales: SONNET });
  pick("Claude Sonnet 5.6");
  await waitFor(() => {
    expect(saved).toEqual([
      ["default", { choice: undefined, modelURI: SONNET }],
    ]);
  });
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("names each account where only the account changes, and beside the scheduled chats", async () => {
  const account = (id: string, label: string) => ({
    id,
    kind: "signed-in",
    label,
  });
  const second = AIGatewayModelURI.Schema.parse(`${SONNET}-b`);
  const list = modelList();
  const sonnet = list.models.find((model) => model.uri === SONNET);
  if (!sonnet) {
    throw new Error("no Sonnet listed");
  }
  answers.set("workspace.models.live.list", () => ({
    ...list,
    connections: [
      ...list.connections,
      { id: "claude-account-1-b", type: "claude-account" },
    ],
    models: [
      ...list.models,
      {
        ...sonnet,
        name: "Sonnet, second account",
        params: { ...sonnet.params, providerConfigId: "claude-account-1-b" },
        uri: second,
      },
    ],
  }));
  answers.set("claudeAccount.live.status", () => ({
    accounts: [
      account("claude-account-1", "Personal"),
      account("claude-account-1-b", "sam@harborline.example"),
    ],
    kind: "signed-in",
  }));
  answers.set("workspace.chatgptAccount.live.status", () => ({
    accounts: [
      { id: "chatgpt-account-1", label: "sam@x.example", state: "signed-in" },
    ],
  }));
  answers.set("workspace.models.live.defaultModelURI", () => SONNET);
  const { pick } = await settingsWith(
    { Flour: SONNET, Rye: LUNA },
    { shows: "Claude Sonnet 5.6" },
  );
  expect(
    screen.getByRole("group", { name: "Picker" }).getAttribute("data-account"),
  ).toBe("Personal");
  pick("Sonnet, second account");
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("NowClaude Sonnet 5.6Personal");
  expect(dialog.textContent).toContain(
    "NewSonnet, second accountsam@harborline.example",
  );
  expect(within(dialog).getByText("Claude Sonnet 5.6 · Personal")).toBeTruthy();
  // The one ChatGPT account there is goes unnamed.
  expect(within(dialog).getByText("GPT-6 Luna")).toBeTruthy();
});
