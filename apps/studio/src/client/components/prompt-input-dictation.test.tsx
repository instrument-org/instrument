import { swapInReplyAtom } from "@/client/drafts/chat-box";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import {
  type DictationPhase,
  type useDictation,
} from "@/client/hooks/use-dictation";
import { type Draft } from "@/shared/drafts";
import { NO_MODELS_THERE } from "@/tests/model-elsewhere";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { PromptInput } from "./prompt-input";

type Dictation = ReturnType<typeof useDictation>;
type OnText = Parameters<typeof useDictation>[0]["onText"];

/** The box's dictation: a take underway, whose words land when the test says so. */
const take = vi.hoisted(() => ({
  onLanded: undefined as (() => void) | undefined,
  onText: undefined as unknown,
  setPhase: (_phase: DictationPhase): void => undefined,
}));
vi.mock(import("@/client/hooks/use-dictation"), async (importOriginal) => ({
  ...(await importOriginal()),
  useDictation: ({ onText }) => {
    // A take writes where the box it started in did.
    take.onText ??= onText;
    const [phase, setPhase] = useState<DictationPhase>({ kind: "recording" });
    take.setPhase = setPhase;
    return {
      accountOffer: { close: () => undefined, trouble: undefined },
      cancel: () => undefined,
      download: {
        close: () => undefined,
        isOpen: false,
        notNow: () => undefined,
        onDownload: () => undefined,
      },
      phase,
      stop: ({ onLanded } = {}) => {
        take.onLanded = onLanded;
      },
    } as Partial<Dictation> as Dictation;
  },
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

// The box brings the words being heard into view, which jsdom has no layout for.
Element.prototype.scrollIntoView = () => undefined;

const CHAT = ChatIdSchema.parse("2026-10-21-dishwashers");
const reply = (id: string, words: string): Draft => ({
  chatId: CHAT,
  createdAt: 1,
  id,
  updatedAt: 1,
  words,
});

afterEach(() => {
  take.onLanded = undefined;
  take.onText = undefined;
  resetDrafts();
});

/** A chat's box writing into `Yes`, with Send pressed while a take spoken into it is underway. */
async function sendWhileSpeaking() {
  resetDrafts([reply("no", "No"), reply("yes", "Yes")]);
  const onSubmit = vi.fn();
  const { store } = renderWithProviders(
    <PromptInput
      draftKey={{ chatId: CHAT, scope: "chat" }}
      isLoading={false}
      modelElsewhere={NO_MODELS_THERE}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onModelChange={() => undefined}
      onSubmit={onSubmit}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^send/i }));
  expect(take.onLanded).toBeDefined();
  const land = () =>
    act(async () => {
      (take.onText as OnText)("to Friday");
      take.onLanded?.();
    });
  const swapIn = (draftId: string) =>
    act(async () => {
      store.set(swapInReplyAtom, { chatId: CHAT, draftId, words: "Yes" });
    });
  const wordsOf = (id: string) =>
    stripDictatedMarks(
      store.get(draftsAtom).find((draft) => draft.id === id)?.words ?? "",
    );
  return { land, onSubmit, swapIn, wordsOf };
}

it("sends the words with the reply they were spoken into", async () => {
  const { land, onSubmit } = await sendWhileSpeaking();
  await land();
  expect(onSubmit).toHaveBeenCalledOnce();
  const [{ prompt }] = onSubmit.mock.calls[0] as [{ prompt: string }];
  expect(stripDictatedMarks(prompt)).toBe("Yes to Friday");
});

it("sends nothing where the box shows another reply by the time they land", async () => {
  const { land, onSubmit, swapIn, wordsOf } = await sendWhileSpeaking();
  await swapIn("no");
  await land();
  expect(wordsOf("yes")).toBe("Yes to Friday");
  expect(wordsOf("no")).toBe("No");

  // Nor once the box changes again, which is what a waiting send goes on.
  await swapIn("yes");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("sends what the box has by then, at a press in it, and leaves the words where they were spoken", async () => {
  const { land, onSubmit, swapIn, wordsOf } = await sendWhileSpeaking();
  await swapIn("no");
  fireEvent.click(screen.getByRole("button", { name: /^send/i }));
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: "No" }),
  );

  await land();
  expect(wordsOf("yes")).toBe("Yes to Friday");
  expect(onSubmit).toHaveBeenCalledOnce();
});

it("puts a failed take read again where it was spoken, after the box moved on", async () => {
  const { swapIn, wordsOf } = await sendWhileSpeaking();
  act(() => {
    take.setPhase({ kind: "idle" });
  });
  await swapIn("no");
  act(() => {
    take.setPhase({ here: true, kind: "transcribing" });
  });
  await act(async () => {
    (take.onText as OnText)("to Friday");
  });
  expect(wordsOf("yes")).toBe("Yes to Friday");
  expect(wordsOf("no")).toBe("No");
});
