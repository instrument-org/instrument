import { describe, expect, it } from "vitest";

import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";

import {
  dismissedOffersIn,
  imageNoticeFor,
  noticeFor,
  readMediaModelOffer,
  readModelStatus,
} from "./model-status";
import { modelStatusScenarios as cases } from "./model-status-scenarios";

describe("readModelStatus and noticeFor", () => {
  it("say one thing for each state the chosen model can be in", () => {
    const read = Object.fromEntries(
      Object.entries(cases).map(([name, input]) => {
        const status = readModelStatus(input);
        const notice = noticeFor(status);
        return [
          name,
          {
            status: status.kind,
            ...(notice && {
              notice: `[${notice.tone}${notice.dismissible ? ", ×" : ""}] ${notice.text}${notice.account ? ` / ${notice.account}` : ""}${notice.action ? ` → ${[notice.action, notice.secondary].flatMap((action) => action?.label ?? []).join(" | ")}` : ""}`,
            }),
          },
        ];
      }),
    );
    expect(read).toMatchInlineSnapshot(`
      {
        "Claude account disconnected": {
          "notice": "[problem] Claude isn’t connected anymore, so Claude Opus 4.5 isn’t available → Connect Claude | Switch to Auto",
          "status": "gone",
        },
        "Claude account disconnected, another Claude account doesn’t list the model": {
          "notice": "[problem] This Claude account isn’t connected anymore → Connect | Switch to Auto",
          "status": "gone",
        },
        "Claude account disconnected, nothing else listed": {
          "notice": "[problem] Claude isn’t connected anymore, so Claude Opus 4.5 isn’t available → Connect Claude | Add a provider",
          "status": "gone",
        },
        "Claude account signed out": {
          "notice": "[problem] You’re signed out of Claude → Sign in | Switch to Auto",
          "status": "gone",
        },
        "Claude account signed out, another Claude account lists the model": {
          "notice": "[problem] You’re signed out of Claude / sam@finchmail.example → Sign in | Switch to sam@harborline.example",
          "status": "gone",
        },
        "Claude account turned off": {
          "notice": "[problem] Claude is turned off, so Claude Opus 4.5 isn’t available → Enable Claude | Switch to Auto",
          "status": "gone",
        },
        "Claude account turned off, another Claude account lists the model": {
          "notice": "[problem] This Claude account is turned off / sam@finchmail.example → Enable | Switch to sam@harborline.example",
          "status": "gone",
        },
        "Instrument signed out": {
          "notice": "[problem] Instrument isn’t connected anymore, so Auto isn’t available → Sign in to Instrument | Choose a model",
          "status": "gone",
        },
        "another computer’s connection, one of the kind here": {
          "status": "ready",
        },
        "another computer’s connection, only another kind here": {
          "notice": "[problem] Anthropic isn’t connected anymore, so Claude Haiku 4.5 isn’t available → Switch to OpenRouter | Add a provider",
          "status": "gone",
        },
        "fine": {
          "status": "ready",
        },
        "its provider couldn’t be reached, trying again": {
          "notice": "[problem] Couldn’t reach OpenRouter → Try again | Switch to Auto",
          "status": "provider-failed",
        },
        "its provider failed to load": {
          "notice": "[problem] Couldn’t load models from OpenRouter → Try again | Switch to Auto",
          "status": "provider-failed",
        },
        "its provider is still being asked": {
          "status": "loading",
        },
        "its provider refused the key": {
          "notice": "[problem] OpenRouter didn’t accept this key → Replace key | Switch to Auto",
          "status": "provider-failed",
        },
        "loading": {
          "status": "loading",
        },
        "newer release listed": {
          "notice": "[offer, ×] A newer version of your model is available. Switch to Claude Sonnet 5.5? → Switch",
          "status": "newer",
        },
        "newer release, offer dismissed": {
          "status": "ready",
        },
        "none chosen": {
          "notice": "[problem] No model chosen → Choose a model",
          "status": "none-chosen",
        },
        "nothing listed": {
          "notice": "[offer] No AI provider yet → Add a provider",
          "status": "no-models",
        },
        "provider removed, same model elsewhere": {
          "notice": "[problem] Anthropic isn’t connected anymore, so Claude Haiku 4.5 isn’t available → Switch to OpenRouter | Add a provider",
          "status": "gone",
        },
        "provider removed, same model through OpenRouter and Instrument": {
          "notice": "[problem] Claude Haiku 4.5 isn’t available anymore → Switch to Instrument | Add a provider",
          "status": "gone",
        },
        "provider turned off, same model elsewhere": {
          "notice": "[problem] Anthropic is turned off, so Claude Haiku 4.5 isn’t available → Enable Anthropic | Switch to OpenRouter",
          "status": "gone",
        },
        "restricted on Instrument, by the plan": {
          "notice": "[problem] Claude Opus 5.5 is unavailable. Claude Opus needs a paid plan. → See plans | Switch to Auto",
          "status": "restricted",
        },
        "restricted, with Auto to fall back on": {
          "notice": "[problem] Claude Opus 5.5 is unavailable. Claude Opus needs a paid plan. → Switch to Auto",
          "status": "restricted",
        },
        "the list failed": {
          "notice": "[problem] Couldn’t load models → Try again",
          "status": "list-failed",
        },
        "withdrawn, its series continues": {
          "status": "ready",
        },
        "withdrawn, nothing continues it": {
          "notice": "[problem] Anthropic doesn’t offer Mystery Model anymore → Switch to Auto",
          "status": "gone",
        },
      }
    `);
  });
});

describe("dismissedOffersIn", () => {
  it("sets aside every offer until the dismissals are read", () => {
    expect(dismissedOffersIn(undefined).has("any>offer")).toBe(true);
  });

  it("takes the offers out of the model-offer dismissals alone", () => {
    expect([
      ...dismissedOffersIn({
        "image-offer/a-call": { at: 1 },
        "model-offer/sonnet>opus": { at: 2 },
      }),
    ]).toEqual(["sonnet>opus"]);
  });
});

describe("readMediaModelOffer", () => {
  const imageModel = (
    canonicalId: string,
    name: string,
    {
      on = "google-key",
      replacedBy,
    }: { on?: string; replacedBy?: string } = {},
  ) => ({
    id: canonicalId,
    maker: "google",
    name,
    params: {},
    ...(replacedBy && {
      replacedBy: AIGatewayModelURI.CanonicalIdSchema.parse(replacedBy),
    }),
    uri: AIGatewayModelURI.Schema.parse(
      `google/${canonicalId}?provider=google&providerConfigId=${on}`,
    ),
  });
  const three = imageModel("gemini-nano-banana-3", "Nano Banana 3");
  const two = imageModel("gemini-3.1-flash-image", "Nano Banana 2", {
    replacedBy: "gemini-nano-banana-3",
  });

  it("offers what replaced the image model, in the chat model offer's words", () => {
    const offer = readMediaModelOffer({
      dismissedOffers: new Set(),
      models: [three, two],
      modelURI: two.uri,
    });
    expect(offer && imageNoticeFor(offer)).toMatchInlineSnapshot(`
      {
        "action": {
          "kind": "switch-image",
          "label": "Switch",
          "uri": "google/gemini-nano-banana-3?provider=google&providerConfigId=google-key",
        },
        "dismissible": true,
        "text": "A newer version of your image model is available. Switch to Nano Banana 3?",
        "tone": "offer",
      }
    `);
  });

  it.each([
    {
      dismissed: [`${two.uri}>gemini-nano-banana-3`],
      models: [three, two],
      state: "once dismissed",
    },
    {
      dismissed: [],
      models: [
        imageModel("gemini-nano-banana-3", "Nano Banana 3", {
          on: "other-key",
        }),
        two,
      ],
      state: "when only another connection lists the newer one",
    },
  ])("offers nothing $state", ({ dismissed, models }) => {
    expect(
      readMediaModelOffer({
        dismissedOffers: new Set(dismissed),
        models,
        modelURI: two.uri,
      }),
    ).toBeUndefined();
  });
});
