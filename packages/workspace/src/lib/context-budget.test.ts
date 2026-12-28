import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import {
  contextOccupancyFromMessages,
  usableContextTokens,
} from "./context-budget";

/** The model being asked, in every case that is not about a switch. */
const MODEL = "model-being-asked";
const PREVIOUS_MODEL = "model-that-answered-earlier";

describe("usableContextTokens", () => {
  it.each([
    { contextLength: undefined, usable: undefined },
    { contextLength: Number.NaN, usable: undefined },
    { contextLength: 0, usable: undefined },
    { contextLength: 200_000, usable: 168_000 },
    // The reserve is capped at a fraction of a window smaller than it.
    { contextLength: 6000, usable: 4800 },
    { contextLength: 500_000, limit: 450_000, usable: 450_000 },
  ])(
    "gives $usable of a $contextLength window, with a working limit of $limit",
    ({ contextLength, limit, usable }) => {
      expect(usableContextTokens(contextLength, undefined, limit)).toBe(usable);
    },
  );
});

describe("contextOccupancyFromMessages", () => {
  const assistant = (
    inputTokens: number | undefined,
    modelId: string = MODEL,
  ) =>
    ({
      metadata: {
        modelId,
        usage:
          inputTokens === undefined
            ? undefined
            : {
                inputTokenDetails: {},
                inputTokens,
                outputTokenDetails: {},
              },
      },
      parts: [],
      role: "assistant",
    }) as unknown as SessionMessage.WithParts;

  const user = () =>
    ({
      metadata: {},
      parts: [],
      role: "user",
    }) as unknown as SessionMessage.WithParts;

  it("returns nothing for a session the model has not answered yet", () => {
    expect(contextOccupancyFromMessages([user()])).toBeUndefined();
  });

  it("reads the newest assistant turn rather than summing the session", () => {
    // Summing would give 180,000, which is roughly the prefix counted once per
    // turn and would trip a 200k window that is barely half spent.
    expect(
      contextOccupancyFromMessages([
        user(),
        assistant(20_000),
        user(),
        assistant(60_000),
        user(),
        assistant(100_000),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 100_000 });
  });

  it("falls back past a turn the provider never counted", () => {
    expect(
      contextOccupancyFromMessages([
        user(),
        assistant(60_000),
        user(),
        assistant(undefined),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 60_000 });
  });

  it("ignores a NaN token count rather than propagating it", () => {
    expect(
      contextOccupancyFromMessages([
        user(),
        assistant(60_000),
        user(),
        assistant(Number.NaN),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 60_000 });
  });

  it("names the model that reported the count", () => {
    expect(
      contextOccupancyFromMessages([user(), assistant(60_000, PREVIOUS_MODEL)]),
    ).toEqual({ modelId: PREVIOUS_MODEL, tokens: 60_000 });
  });

  it("prefers the newest count over an older one from the model being asked", () => {
    // The older count is this model's, but it was measured before everything
    // since, so it describes a smaller history than the one that exists.
    expect(
      contextOccupancyFromMessages([
        user(),
        assistant(20_000),
        user(),
        assistant(90_000, PREVIOUS_MODEL),
      ]),
    ).toEqual({ modelId: PREVIOUS_MODEL, tokens: 90_000 });
  });
});

describe("contextOccupancyFromMessages with encrypted reasoning", () => {
  const ENCRYPTED = "x".repeat(4334);
  /** What each reply's own request reported as reasoning. */
  const REASONING_TOKENS = 650;

  type Reasoning = { encrypted?: string; itemId?: string; signature?: string };

  const user = () =>
    ({
      id: StoreId.newMessageId(),
      metadata: {},
      parts: [],
      role: "user",
    }) as unknown as SessionMessage.WithParts;

  const reply = (inputTokens: number | undefined, reasoning: Reasoning[]) =>
    ({
      id: StoreId.newMessageId(),
      metadata: {
        modelId: MODEL,
        usage:
          inputTokens === undefined
            ? undefined
            : {
                inputTokenDetails: {},
                inputTokens,
                outputTokenDetails: { reasoningTokens: REASONING_TOKENS },
              },
      },
      parts: [
        ...reasoning.map(({ encrypted, itemId, signature }) => ({
          metadata: { id: StoreId.newPartId() },
          providerMetadata:
            signature === undefined
              ? {
                  openai: {
                    itemId: itemId ?? null,
                    reasoningEncryptedContent: encrypted ?? null,
                  },
                }
              : { anthropic: { signature } },
          text: "",
          type: "reasoning",
        })),
        { metadata: { id: StoreId.newPartId() }, text: "Done.", type: "text" },
      ],
      role: "assistant",
    }) as unknown as SessionMessage.WithParts;

  it("adds the reasoning earlier turns send, which the provider does not count", () => {
    expect(
      contextOccupancyFromMessages([
        user(),
        reply(1_000, [{ encrypted: ENCRYPTED, itemId: "rs_1" }]),
        user(),
        reply(5_000, []),
        user(),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 5_000 + REASONING_TOKENS });
  });

  it("adds nothing for the turn in progress, which the provider counts", () => {
    expect(
      contextOccupancyFromMessages([
        user(),
        reply(1_000, [{ encrypted: ENCRYPTED, itemId: "rs_1" }]),
        reply(5_000, [{ encrypted: ENCRYPTED, itemId: "rs_2" }]),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 5_000 });
  });

  it("adds the counted reply's own reasoning once a user message follows it, and not what its count took in", () => {
    // rs_1 was input to the request rs_2's reply answered, inside its turn,
    // so 5,000 has it; rs_2 was that request's output.
    expect(
      contextOccupancyFromMessages([
        user(),
        reply(1_000, [{ encrypted: ENCRYPTED, itemId: "rs_1" }]),
        reply(5_000, [{ encrypted: ENCRYPTED, itemId: "rs_2" }]),
        user(),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 5_000 + REASONING_TOKENS });
  });

  it("counts a reply's reported reasoning once however many items it sends", () => {
    expect(
      contextOccupancyFromMessages([
        user(),
        reply(1_000, [
          { encrypted: ENCRYPTED, itemId: "rs_1" },
          { encrypted: ENCRYPTED, itemId: "rs_2" },
        ]),
        user(),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 1_000 + REASONING_TOKENS });
  });

  it("counts only what `sent` carries", () => {
    const messages = [
      user(),
      reply(1_000, [{ encrypted: ENCRYPTED, itemId: "rs_1" }]),
      user(),
    ];

    expect(
      contextOccupancyFromMessages(messages, [
        user(),
        reply(1_000, []),
        user(),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 1_000 });
  });

  it("gives a chat with no encrypted reasoning its reported count", () => {
    expect(
      contextOccupancyFromMessages([
        user(),
        reply(1_000, [
          { signature: "anthropic-signature" },
          { itemId: "rs_1" },
        ]),
        user(),
        reply(5_000, []),
        user(),
      ]),
    ).toEqual({ modelId: MODEL, tokens: 5_000 });
  });
});
