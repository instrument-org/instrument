import { WORDS_SETTLE_MS } from "@/client/drafts/settle-words";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { NO_MODELS_THERE } from "@/tests/model-elsewhere";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  type AttachedItem,
  PromptInput,
  type PromptInputRef,
} from "./prompt-input";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

const CHAT = ChatIdSchema.parse("2026-10-21-dishwashers");

/** Bytes with no file behind them, which the reply has no path of until they are written. */
const PICTURE: AttachedItem = {
  id: "picture",
  mimeType: "image/png",
  name: "image.png",
  size: 2,
  source: { file: new Blob(["hi"]) },
  type: "file",
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  resetDrafts();
});

it.each([
  ["keeps its reply while it shows a picture not written yet", [PICTURE], 1],
  ["takes its reply away with nothing left in it", [], 0],
])("a chat's box whose words are erased %s", (_case, items, replies) => {
  resetDrafts([
    { chatId: CHAT, createdAt: 1, id: "r", updatedAt: 1, words: "See this" },
  ]);
  const box = createRef<PromptInputRef>();
  const { store } = renderWithProviders(
    <PromptInput
      draftKey={{ chatId: CHAT, scope: "chat" }}
      isLoading={false}
      modelElsewhere={NO_MODELS_THERE}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onModelChange={() => undefined}
      onSubmit={() => undefined}
      ref={box}
    />,
  );

  act(() => {
    box.current?.swapIn({ items, prompt: "" });
  });
  act(() => {
    vi.advanceTimersByTime(WORDS_SETTLE_MS);
  });

  expect(store.get(draftsAtom).map(({ words }) => words)).toEqual(
    Array.from({ length: replies }, () => ""),
  );
});
