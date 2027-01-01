import { renderInBrowser } from "@/tests/render-browser";
import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ComposerActions } from "./composer-actions";
import { ComposerFrame } from "./composer-frame";
import { type ComputerChoice, ComputerPicker } from "./computer-picker";
import { ModelPicker } from "./model-picker";
import { NewChatProjectButton } from "./window/new-chat-project-button";

const modelNamed = (
  name: string,
  provider: "anthropic" | "claude-account" = "anthropic",
) => {
  const params = {
    provider,
    providerConfigId: AIProviderConfigIdSchema.parse("connection"),
  };
  return AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: "claude-sonnet-5.6",
    features: ["inputText", "outputText", "tools"],
    name,
    params,
    providerId: "anthropic/claude-sonnet-5.6",
    providerName: "Anthropic",
    tags: [],
    uri: AIGatewayModelURI.fromModel({
      author: "anthropic",
      canonicalId: AIGatewayModel.CanonicalIdSchema.parse("claude-sonnet-5.6"),
      params,
    }),
  });
};

// Only what the chip reads: the rest is for its menu, which stays closed.
const here = {
  device: "here",
  form: "desktop",
  name: "Mac Studio",
  thisDevice: true,
} as unknown as NonNullable<ComputerChoice["picked"]>;
const office = {
  ...here,
  device: "office",
  name: "Office iMac",
  thisDevice: false,
};

async function renderRow({
  account,
  away = false,
  model = "Claude Sonnet 5.6",
}: { account?: string; away?: boolean; model?: string } = {}) {
  const picked = away ? office : here;
  const selected = modelNamed(
    model,
    account === undefined ? "anthropic" : "claude-account",
  );
  await renderInBrowser(
    <div data-testid="host" style={{ paddingTop: 80, width: 640 }}>
      <ComposerFrame
        actions={
          <ComposerActions
            end={
              <>
                <ModelPicker
                  className="min-w-0 shrink"
                  connections={[
                    {
                      id: selected.params.providerConfigId,
                      name: account ?? "Anthropic",
                      type: selected.params.provider,
                    },
                    // An account is named only beside another of its plan.
                    ...(account === undefined
                      ? []
                      : [
                          {
                            id: AIProviderConfigIdSchema.parse("other"),
                            name: "sam@harborline.example",
                            type: selected.params.provider,
                          },
                        ]),
                  ]}
                  models={[selected]}
                  modelURI={selected.uri}
                  onValueChange={vi.fn()}
                  selectedModel={selected}
                />
                <button className="size-8 shrink-0" type="button">
                  Go
                </button>
              </>
            }
            start={
              <>
                <button className="size-7 shrink-0" type="button">
                  +
                </button>
                <NewChatProjectButton
                  isOpen={false}
                  onNew={vi.fn()}
                  onOpenChange={vi.fn()}
                  onPick={vi.fn()}
                  onReturnFocus={vi.fn()}
                  picked={undefined}
                  projects={[]}
                />
                <ComputerPicker
                  choice={
                    {
                      computers: [here, office],
                      here: "here",
                      picked,
                    } as unknown as ComputerChoice
                  }
                  onReturnFocus={vi.fn()}
                />
              </>
            }
          />
        }
        maxHeight={400}
      >
        <div>words</div>
      </ComposerFrame>
    </div>,
  );
  await document.fonts.ready;
  const host = page.getByTestId("host").element() as HTMLElement;
  const row = host.querySelector<HTMLElement>('[data-slot="composer-actions"]');
  if (!row) {
    throw new Error("the row is not mounted");
  }
  /** What shows at a width: the folds not dropped, and the names cut short. */
  return async (width: number) => {
    host.style.width = `${width}px`;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const shown = [...row.querySelectorAll<HTMLElement>("[data-fold]")].filter(
      (fold) => getComputedStyle(fold).visibility === "visible",
    );
    const cut = shown
      .flatMap((fold) => [
        fold,
        ...fold.querySelectorAll<HTMLElement>(".truncate"),
      ])
      .filter((element) => element.matches(".truncate"))
      .filter((element) => element.scrollWidth > element.clientWidth);
    const send = page.getByRole("button", { name: "Go" }).element();
    return {
      cut: cut.map((element) => element.clientWidth),
      overflow:
        send.getBoundingClientRect().right - row.getBoundingClientRect().right,
      shown: shown.map((fold) => fold.dataset.fold),
    };
  };
}

it.each([
  {
    account: "sam@finchmail.example (Harborline Print)",
    away: false,
    order: [
      "project computer model-name model-maker model-account model-caret",
      "project computer model-name model-maker model-caret",
      "project model-name model-maker model-caret",
      "model-name model-maker model-caret",
      "model-name model-caret",
      "model-name",
      "",
    ],
  },
  {
    account: undefined,
    away: false,
    order: [
      "project computer model-name model-maker model-caret",
      "project model-name model-maker model-caret",
      "model-name model-maker model-caret",
      "model-name model-caret",
      "model-name",
      "",
    ],
  },
  {
    account: undefined,
    away: true,
    order: [
      "project other-computer model-name model-maker model-caret",
      "other-computer model-name model-maker model-caret",
      "other-computer model-name model-caret",
      "other-computer model-name",
      "model-name",
      "",
    ],
  },
])(
  "shows each name whole or not at all at every width, the same narrowing as widening (away: $away, account: $account)",
  async ({ account, away, order }) => {
    const at = await renderRow({ account, away });
    const widths = Array.from({ length: 57 }, (_, step) => 760 - step * 10);
    const narrowing = new Map<number, string>();
    const steps: string[] = [];
    for (const width of widths) {
      const { cut, overflow, shown } = await at(width);
      expect(cut, `${width}px`).toEqual([]);
      expect(overflow, `${width}px`).toBeLessThanOrEqual(0.5);
      const words = shown.join(" ");
      narrowing.set(width, words);
      if (steps.at(-1) !== words) {
        steps.push(words);
      }
    }
    for (const width of widths.toReversed()) {
      expect((await at(width)).shown.join(" "), `${width}px`).toBe(
        narrowing.get(width),
      );
    }
    expect(steps).toEqual(order);
  },
);

it("cuts a long model name only while a readable length of it shows", async () => {
  const at = await renderRow({ model: "Mistral Large Instruct Preview" });
  const cuts: number[] = [];
  for (let width = 640; width >= 200; width -= 10) {
    const { cut, overflow } = await at(width);
    expect(overflow, `${width}px`).toBeLessThanOrEqual(0.5);
    cuts.push(...cut);
  }
  expect(cuts.length).toBeGreaterThan(0);
  expect(Math.min(...cuts)).toBeGreaterThanOrEqual(71);
});

it("names a chip on hover once its name is dropped", async () => {
  const at = await renderRow({ away: true });
  await at(200);
  await userEvent.hover(
    page.getByRole("button", { name: "Computer: Office iMac" }),
  );
  await expect
    .element(page.getByRole("tooltip"))
    .toHaveTextContent("Office iMac");
});
