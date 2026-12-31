import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import {
  AIProviderConfigIdSchema,
  APP_NAME,
  OUR_MODELS,
} from "@instrument-org/shared";

import { type ListFailure } from "./list-failure-words";
import { offerKeyOf, type readModelStatus } from "./model-status";

/**
 * What each kind of connection is called when the person gave it no name of
 * its own, as the provider metadata says, which is what a listed model's
 * `providerName` reads in the app.
 */
const providerDisplayNames = {
  anthropic: "Anthropic",
  "claude-account": "Claude",
  instrument: APP_NAME,
  openrouter: "OpenRouter",
} as const;

/**
 * Every state the chosen model can be in, as the inputs that put it there:
 * read by the unit test that pins what each one says, and by the debug page
 * that draws each one, so the two cannot drift apart.
 */
const model = ({
  author = "anthropic",
  canonicalId,
  config = "anthropic-key",
  name,
  provider = "anthropic" as const,
  providerId,
  providerName = providerDisplayNames[provider],
  replacedBy,
  restricted,
}: {
  author?: string;
  canonicalId: string;
  config?: string;
  name: string;
  provider?: "anthropic" | "claude-account" | "instrument" | "openrouter";
  providerId?: string;
  providerName?: string;
  replacedBy?: string;
  restricted?: string;
}) => {
  const params = {
    provider,
    providerConfigId: AIProviderConfigIdSchema.parse(config),
  };
  return AIGatewayModel.Schema.parse({
    author,
    canonicalId,
    features: [],
    name,
    params,
    providerId: providerId ?? `${author}/${canonicalId}`,
    providerName,
    tags: [],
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

const auto = model({
  author: OUR_MODELS.author,
  canonicalId: "auto",
  config: "instrument",
  name: "Auto",
  provider: "instrument",
  providerId: OUR_MODELS.text.id,
});
const sonnet55 = model({
  canonicalId: "claude-sonnet-5.5",
  name: "Claude Sonnet 5.5",
});
const sonnet5 = model({
  canonicalId: "claude-sonnet-5",
  name: "Claude Sonnet 5",
  replacedBy: "claude-sonnet-5.5",
});
const opus = model({
  canonicalId: "claude-opus-5.5",
  name: "Claude Opus 5.5",
  restricted: "Claude Opus needs a paid plan.",
});
const viaOpenRouter = model({
  canonicalId: "claude-haiku-4.5",
  config: "openrouter-key",
  name: "Claude Haiku 4.5",
  provider: "openrouter",
});

const viaInstrument = model({
  canonicalId: "claude-haiku-4.5",
  config: "instrument",
  name: "Claude Haiku 4.5",
  provider: "instrument",
});

const restrictedOurs = model({
  canonicalId: "claude-opus-5.5",
  config: "instrument",
  name: "Claude Opus 5.5",
  provider: "instrument",
  restricted: "Claude Opus needs a paid plan.",
});

const listed = [auto, sonnet55, sonnet5, opus, viaOpenRouter];

/** A URI for a model no list holds any more. */
const goneURI = (canonicalId: string, config = "anthropic-key") =>
  model({ canonicalId, config, name: canonicalId }).uri;

const openRouterFailed = (reason: ListFailure["reason"]): ListFailure[] => [
  {
    config: {
      displayName: "OpenRouter",
      id: AIProviderConfigIdSchema.parse("openrouter-key"),
      type: "openrouter",
    },
    message: "no list",
    reason,
  },
];

// This computer's connections, in the order added, for the cases about a URI
// another computer chose.
const here = [
  {
    id: AIProviderConfigIdSchema.parse("anthropic-key"),
    type: "anthropic" as const,
  },
  {
    id: AIProviderConfigIdSchema.parse("openrouter-key"),
    type: "openrouter" as const,
  },
  {
    id: AIProviderConfigIdSchema.parse("instrument"),
    type: "instrument" as const,
  },
];

const none = new Set<string>();
// The removed connection is named by its kind only where a name is known; the
// case below that leaves it out reads the fallback.

/** A model on a Claude account no list holds any more. */
const claudeAccountURI = model({
  canonicalId: "claude-opus-4.5",
  config: "claude-account",
  name: "Claude Opus 4.5",
  provider: "claude-account",
}).uri;

/** The same model on a second Claude account, the work one, named by its label as each of several is. */
const opusAtWork = model({
  canonicalId: "claude-opus-4.5",
  config: "claude-account-work",
  name: "Claude Opus 4.5",
  provider: "claude-account",
  providerName: "sam@harborline.example",
});

// This computer with only the work Claude account usable.
const workAccountHere = [
  {
    id: AIProviderConfigIdSchema.parse("claude-account-work"),
    type: "claude-account" as const,
  },
];

const homeAccount = {
  id: "claude-account",
  label: "sam@finchmail.example",
  type: "claude-account" as const,
};
const workAccount = {
  id: "claude-account-work",
  label: "sam@harborline.example",
  type: "claude-account" as const,
};

export const modelStatusScenarios = {
  loading: { dismissedOffers: none, isLoading: true, models: listed },
  fine: { dismissedOffers: none, models: listed, modelURI: sonnet55.uri },
  "newer release listed": {
    dismissedOffers: none,
    models: listed,
    modelURI: sonnet5.uri,
  },
  "newer release, offer dismissed": {
    dismissedOffers: new Set([offerKeyOf(sonnet5, sonnet55)]),
    models: listed,
    modelURI: sonnet5.uri,
  },
  "restricted, with Auto to fall back on": {
    dismissedOffers: none,
    models: listed,
    modelURI: opus.uri,
  },
  "restricted on Instrument, by the plan": {
    dismissedOffers: none,
    models: [auto, restrictedOurs],
    modelURI: restrictedOurs.uri,
  },
  "withdrawn, its series continues": {
    connections: here,
    dismissedOffers: none,
    models: listed,
    modelURI: goneURI("claude-sonnet-4.5"),
  },
  "provider removed, same model elsewhere": {
    dismissedOffers: none,
    models: listed,
    modelURI: goneURI("claude-haiku-4.5", "removed-key"),
    providerNames: new Map([["anthropic", "Anthropic"]]),
  },
  "provider turned off, same model elsewhere": {
    disabled: new Set(["off-key"]),
    dismissedOffers: none,
    models: listed,
    modelURI: goneURI("claude-haiku-4.5", "off-key"),
    providerNames: new Map([["anthropic", "Anthropic"]]),
  },
  "Claude account signed out": {
    dismissedOffers: none,
    models: listed,
    modelURI: claudeAccountURI,
    providerNames: new Map([["claude-account", "Claude account"]]),
    signedOut: new Set(["claude-account"]),
  },
  "Claude account turned off": {
    accounts: [homeAccount],
    disabled: new Set(["claude-account"]),
    dismissedOffers: none,
    models: listed,
    modelURI: claudeAccountURI,
    providerNames: new Map([["claude-account", "Claude"]]),
  },
  "Claude account turned off, another Claude account lists the model": {
    accounts: [homeAccount, workAccount],
    connections: workAccountHere,
    disabled: new Set(["claude-account"]),
    dismissedOffers: none,
    models: [...listed, opusAtWork],
    modelURI: claudeAccountURI,
    providerNames: new Map([["claude-account", "Claude"]]),
  },
  "Claude account signed out, another Claude account lists the model": {
    accounts: [homeAccount, workAccount],
    connections: workAccountHere,
    dismissedOffers: none,
    models: [...listed, opusAtWork],
    modelURI: claudeAccountURI,
    providerNames: new Map([["claude-account", "Claude"]]),
    signedOut: new Set(["claude-account"]),
  },
  "Claude account disconnected": {
    dismissedOffers: none,
    models: listed,
    modelURI: claudeAccountURI,
    providerNames: new Map([["claude-account", "Claude"]]),
  },
  "Claude account disconnected, another Claude account doesn’t list the model":
    {
      accounts: [workAccount],
      connections: workAccountHere,
      dismissedOffers: none,
      models: listed,
      modelURI: claudeAccountURI,
      providerNames: new Map([["claude-account", "Claude"]]),
    },
  "Claude account disconnected, nothing else listed": {
    dismissedOffers: none,
    models: [],
    modelURI: claudeAccountURI,
    providerNames: new Map([["claude-account", "Claude"]]),
  },
  "Instrument signed out": {
    dismissedOffers: none,
    models: [sonnet55],
    modelURI: auto.uri,
    providerNames: new Map([["instrument", APP_NAME]]),
  },
  "provider removed, same model through OpenRouter and Instrument": {
    dismissedOffers: none,
    // Instrument listed last, so only the preference can put it first.
    models: [...listed, viaInstrument],
    modelURI: goneURI("claude-haiku-4.5", "removed-key"),
  },
  "another computer’s connection, one of the kind here": {
    connections: here,
    dismissedOffers: none,
    models: listed,
    modelURI: goneURI("claude-sonnet-5.5", "their-anthropic-key"),
  },
  "another computer’s connection, only another kind here": {
    connections: here,
    dismissedOffers: none,
    models: listed,
    modelURI: goneURI("claude-haiku-4.5", "their-anthropic-key"),
    providerNames: new Map([["anthropic", "Anthropic"]]),
  },
  "withdrawn, nothing continues it": {
    dismissedOffers: none,
    models: listed,
    modelURI: goneURI("mystery-model"),
  },
  "its provider failed to load": {
    dismissedOffers: none,
    errors: openRouterFailed("unknown"),
    models: [auto, sonnet55],
    modelURI: viaOpenRouter.uri,
  },
  "its provider refused the key": {
    dismissedOffers: none,
    errors: openRouterFailed("refused"),
    models: [auto, sonnet55],
    modelURI: viaOpenRouter.uri,
  },
  "its provider couldn’t be reached, trying again": {
    connections: here.map((connection) => ({
      ...connection,
      isLoading: connection.type === "openrouter",
    })),
    dismissedOffers: none,
    errors: openRouterFailed("unreachable"),
    models: [auto, sonnet55],
    modelURI: viaOpenRouter.uri,
  },
  "its provider is still being asked": {
    connections: here.map((connection) => ({
      ...connection,
      isLoading: connection.type === "openrouter",
    })),
    dismissedOffers: none,
    models: [auto, sonnet55],
    modelURI: viaOpenRouter.uri,
  },
  "the list failed": {
    dismissedOffers: none,
    isError: true,
    modelURI: sonnet55.uri,
  },
  "none chosen": { dismissedOffers: none, models: listed },
  "nothing listed": { dismissedOffers: none, models: [] },
} satisfies Record<string, Parameters<typeof readModelStatus>[0]>;
