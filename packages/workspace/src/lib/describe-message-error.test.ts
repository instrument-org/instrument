import {
  EMPTY_RESPONSE_MESSAGE,
  STREAM_ENDED_EARLY_MESSAGE,
} from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { describeMessageError } from "./describe-message-error";

type MessageError = NonNullable<SessionMessage.Assistant["metadata"]["error"]>;

// The text a provider sent, which is what must never reach the transcript.
const UPSTREAM_THROTTLE_TEXT =
  '{"code":429,"message":"openai/gpt-5.6-luna is temporarily rate-limited upstream. Please retry shortly, or add your own key to accumulate your rate limits: https://openrouter.ai/settings/integrations","metadata":{"error_type":"rate_limit_exceeded"}}';

const cases: Record<string, MessageError> = {
  "a full disk": { kind: "disk-full", message: "database or disk is full" },
  "a missing API key": { kind: "api-key", message: "No API key found" },
  "a payload over the context window": {
    classification: "context-overflow",
    kind: "api-call",
    message: "prompt is too long: 213462 tokens > 200000 maximum",
    name: "AI_APICallError",
    statusCode: 400,
    url: "https://example.com/gateway/openrouter/v1/chat/completions",
  },
  "a rejection nothing could name": {
    classification: "unknown",
    kind: "unknown",
    message: "boom",
  },
  "a throttle reported inside a 200 stream": {
    classification: "rate-limit",
    kind: "unknown",
    message: UPSTREAM_THROTTLE_TEXT,
  },
  "a reply that fell into a loop": {
    kind: "repetition",
    message: "The reply kept repeating itself and was stopped",
  },
  "a reply that only thought": {
    kind: "repetition",
    message:
      "The reply opened 100 reasoning parts with no words and no reply, and was stopped",
    reasoningOnly: true,
  },
  "a turn whose steps repeated": {
    kind: "repetition",
    message:
      "The turn's last 5 steps made the same tool calls and got the same results",
    repeatedSteps: true,
  },
  "a turn the user stopped": { kind: "aborted", message: "Aborted" },
  "a reply the provider's content rules blocked": {
    classification: "content-policy",
    kind: "unknown",
    message: "The provider's content filter stopped the model's reply.",
  },
  "content the provider refused": {
    classification: "unsendable-content",
    kind: "api-call",
    message: "Could not process image",
    name: "AI_APICallError",
    statusCode: 400,
    url: "https://example.com/gateway/openrouter/v1/chat/completions",
  },
};

describe("describeMessageError", () => {
  it("says what the user is looking at, in our words", () => {
    const described = Object.fromEntries(
      Object.entries(cases).map(([name, error]) => [
        name,
        describeMessageError(error),
      ]),
    );
    expect(described).toMatchInlineSnapshot(`
      {
        "a full disk": {
          "detail": "Your disk is full, so Instrument can't save its work. Free up some space, then try again.",
          "summary": "Disk is full",
        },
        "a missing API key": {
          "detail": "No usable API key was found for this model. Check the model's provider settings.",
          "summary": "No API key",
        },
        "a payload over the context window": {
          "detail": "This chat is longer than the model accepts. Start a new chat or switch models. For a model running on this computer, raising its context length also works.",
          "summary": "Too long for this model",
        },
        "a rejection nothing could name": {
          "detail": "Try again, or start a new task.",
          "summary": "Something went wrong",
        },
        "a reply that fell into a loop": {
          "detail": "The model got stuck saying the same thing over and over, so Instrument stopped it. Try again, or switch to another model.",
          "summary": "Model got stuck repeating itself",
        },
        "a reply that only thought": {
          "detail": "The model kept thinking without replying, so Instrument stopped it. Try again, or switch to another model.",
          "summary": "Model got stuck thinking",
        },
        "a reply the provider's content rules blocked": {
          "detail": "The model's provider stopped this reply under its content rules. Rewording your message, or switching to another model, can get past it.",
          "summary": "Blocked by the provider's content rules",
        },
        "a throttle reported inside a 200 stream": {
          "detail": "The model is busy right now. Trying again in a moment usually clears it.",
          "summary": "Model is busy",
        },
        "a turn the user stopped": {
          "detail": "This turn was stopped.",
          "summary": "Stopped",
        },
        "a turn whose steps repeated": {
          "detail": "The model got stuck repeating the same step, so Instrument stopped it. Try again, or switch to another model.",
          "summary": "Model got stuck repeating itself",
        },
        "content the provider refused": {
          "detail": "The model wouldn't accept something in this chat, like an attached file. Starting a new chat leaves it behind.",
          "summary": "Content the model refused",
        },
      }
    `);
  });

  it("repeats nothing the provider wrote", () => {
    const { detail, summary } = describeMessageError({
      classification: "rate-limit",
      kind: "unknown",
      message: UPSTREAM_THROTTLE_TEXT,
    });

    for (const leak of ["openrouter", "gpt-5.6-luna", "http", "your own key"]) {
      expect(`${summary} ${detail}`.toLowerCase()).not.toContain(leak);
    }
  });

  it("describes a classified rejection by what it was, not how it arrived", () => {
    // Same condition, one shape per whether the provider had already sent its
    // response headers. The user is in the same position either way.
    const streamed = describeMessageError({
      classification: "rate-limit",
      kind: "unknown",
      message: UPSTREAM_THROTTLE_TEXT,
    });
    const failed = describeMessageError({
      classification: "rate-limit",
      kind: "api-call",
      message: "Too many requests",
      name: "AI_APICallError",
      statusCode: 429,
      url: "https://example.com/gateway",
    });

    expect(streamed).toEqual(failed);
  });

  it("names the connection for a failed connection, whatever status relayed it, and the provider otherwise", () => {
    const relayed = {
      classification: "transient",
      kind: "api-call",
      message: "fetch failed",
      name: "AI_APICallError",
      responseBody:
        '{"error":{"message":"fetch failed","type":"gateway_error"}}',
      statusCode: 500,
      url: "https://example.com/v1/chat/completions",
    } as const;
    expect(describeMessageError(relayed).summary).toBe("Couldn't connect");
    expect(
      describeMessageError({
        classification: "transient",
        kind: "unknown",
        message: "terminated",
      }).summary,
    ).toBe("Provider problem");
    expect(
      describeMessageError({
        ...relayed,
        message: "Service Unavailable",
        statusCode: 503,
      }).summary,
    ).toBe("Provider problem");
  });

  it("says a reply that stopped partway was cut off, before or after its output began", () => {
    const beforeOutput = describeMessageError({
      classification: "transient",
      kind: "api-call",
      message: STREAM_ENDED_EARLY_MESSAGE,
      name: "AI_APICallError",
      statusCode: 500,
      url: "https://example.com/gateway/chatgpt-account/responses",
    });
    const afterOutput = describeMessageError({
      classification: "transient",
      kind: "unknown",
      message: STREAM_ENDED_EARLY_MESSAGE,
    });

    expect(afterOutput).toEqual(beforeOutput);
    expect(beforeOutput).toMatchInlineSnapshot(`
      {
        "detail": "The model stopped partway through its reply. Try again.",
        "summary": "Reply was cut off",
      }
    `);
  });

  it("says a reply with nothing in it was empty", () => {
    expect(
      describeMessageError({
        classification: "transient",
        kind: "unknown",
        message: EMPTY_RESPONSE_MESSAGE,
      }),
    ).toMatchInlineSnapshot(`
      {
        "detail": "The model sent back an empty reply. Try again.",
        "summary": "Empty reply",
      }
    `);
  });
});
